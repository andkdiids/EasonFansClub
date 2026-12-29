import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createWebAccountHandle, deriveWebAccountEnrollmentHandle, digestWebAccountHandle } from '../lib/web-account-session-fence'
import { createWebAccountStore } from '../lib/web-account-store'
import { isCurrentWebAccountProof,mayRenewWebAccountSlot,webAccountCredentialLifetime } from '../lib/web-account-validity'
import { defaultWebAccountAdminConfig,getWebAccountAdminConfig,saveWebAccountAdminConfig } from '../lib/web-account-admin-config'

const url = process.env.WEB_ACCOUNT_TEST_DATABASE_URL
const parsed = url ? new URL(url) : null
const isolated = parsed?.hostname === '127.0.0.1' && parsed.pathname === '/ecfc_web_account_qa'

test('isolated Web containers accept only their own valid slots; parallel switches pin original actors', { skip: !isolated, timeout: 45_000 }, async () => {
  const db = new PrismaClient({ datasources: { db: { url } } })
  const now = new Date('2098-02-13T04:00:00.000Z')
  const past = new Date(now.getTime() - 3600000)
  const later = new Date(now.getTime() + 3600000)
  const expired = new Date(now.getTime() - 1)
  const a = 'synthetic-web-account-a'
  const b = 'synthetic-web-account-b'
  const c = 'synthetic-web-account-c'
  const detached = createWebAccountHandle()
  const fixture = createWebAccountHandle()
  try {
    await db.user.createMany({ data: [a, b, c].map(id => ({ id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'synthetic-only' })) })
    const group = await db.webAccountContainer.create({ data: { handleDigest: fixture.digest, expiresAt: later } })
    const another = await db.webAccountContainer.create({ data: { handleDigest: detached.digest, expiresAt: later } })
    const slot = async (containerId: string, userId: string, expiresAt = later) =>
      db.webAccountSlot.create({ data: { containerId, userId, authenticatedAt: past, expiresAt, lastUsedAt: past } })
    const sa = await slot(group.id, a)
    const sb = await slot(group.id, b)
    const sc = await slot(group.id, c, expired)
    const foreign = await slot(another.id, c)
    await db.webAccountContainer.update({ where: { id: group.id }, data: { activeSlotId: sa.id } })
    const view = (generation: string) => ({ containerId: group.id, generation })
    const store = createWebAccountStore(db, async (tx, entry) => !(await tx.accountSecurityLog.findFirst({
      where: { userId: entry.userId, action: 'PASSWORD_RESET_SUCCEEDED', createdAt: { gt: entry.authenticatedAt } }, select: { id: true },
    })), () => now)

    assert.equal(await store.resolve(createWebAccountHandle().handle), null)
    assert.deepEqual(await store.resolveDocument(createWebAccountHandle().handle),{kind:'invalid'})
    assert.deepEqual(await store.resolveDocument(fixture.handle),{kind:'active',actor:{containerId:group.id,slotId:sa.id,userId:a,generation:1}})
    assert.deepEqual(await store.resolveDocument(detached.handle),{kind:'recovery',view:{containerId:another.id,generation:1}})
    assert.equal(await store.resolve(detached.handle), null)
    assert.deepEqual(await store.resolveRecovery(detached.handle), { containerId: another.id, generation: another.generation })
    assert.equal(await store.resolveRecovery(fixture.handle), null)
    assert.equal(await store.resolveRecovery(createWebAccountHandle().handle), null)
    assert.equal((await store.switch(fixture.handle, view('1'), foreign.id)).code, 'SLOT_NOT_AVAILABLE')
    assert.equal((await store.switch(fixture.handle, view('1'), sc.id)).code, 'REAUTH_REQUIRED')
    const pinned = await store.admitWrite(fixture.handle, view('1'))
    assert.equal(pinned.code, 'ADMITTED')
    assert.equal('actor' in pinned && pinned.actor?.userId, a)

    const parallel = await Promise.all(Array.from({ length: 8 }, () => store.switch(fixture.handle, view('1'), sb.id)))
    assert.equal(parallel.filter(result => result.code === 'SWITCHED').length, 1)
    assert.equal(parallel.filter(result => result.code === 'STALE_ACCOUNT_VIEW').length, 7)
    assert.deepEqual(await store.resolve(fixture.handle), { containerId: group.id, slotId: sb.id, userId: b, generation: 2 })
    assert.equal((await store.admitWrite(fixture.handle, view('1'))).code, 'STALE_ACCOUNT_VIEW')
    assert.equal('actor' in pinned && pinned.actor?.userId, a)
    assert.equal((await store.switch(fixture.handle, view('2'), sb.id)).code, 'SWITCHED')
    assert.equal((await store.resolve(fixture.handle))?.generation, 2)
    await db.accountSecurityLog.create({ data: { userId: b, action: 'PASSWORD_RESET_SUCCEEDED', createdAt: now } })
    assert.equal(await store.resolve(fixture.handle), null)
    assert.deepEqual(await store.resolveRecovery(fixture.handle), { containerId: group.id, generation: 2 })
    assert.deepEqual(await store.resolveDocument(fixture.handle),{kind:'recovery',view:{containerId:group.id,generation:2}})
    assert.equal((await store.switch(fixture.handle, view('2'), sb.id)).code, 'REAUTH_REQUIRED')
    assert.equal((await store.switch(fixture.handle, view('2'), sa.id)).code, 'SWITCHED')
    assert.equal((await store.resolve(fixture.handle))?.userId, a)
    await db.webAccountContainer.update({ where: { id: group.id }, data: { activeSlotId: foreign.id } })
    assert.equal(await store.resolve(fixture.handle), null)
    await db.webAccountContainer.update({ where: { id: group.id }, data: { revokedAt: now } })
    assert.equal(await store.resolveRecovery(fixture.handle), null)
    assert.deepEqual(await store.resolveDocument(fixture.handle),{kind:'invalid'})
    assert.equal((await store.switch(fixture.handle, view('3'), sa.id)).code, 'AUTH_REQUIRED')
  } finally {
    await db.webAccountContainer.deleteMany({ where: { handleDigest: { in: [fixture.digest, detached.digest] } } })
    await db.user.deleteMany({ where: { id: { in: [a, b, c] } } })
    await db.$disconnect()
  }
})


test('synthetic account lifecycle stays within one browser and expires without credential reuse', { skip: !isolated, timeout: 45_000 }, async () => {
  const db = new PrismaClient({ datasources: { db: { url } } })
  const start = new Date('2098-03-13T04:00:00.000Z').getTime()
  let tick = start
  const clock = () => new Date(tick)
  const a = 'synthetic-web-lifecycle-a'
  const b = 'synthetic-web-lifecycle-b'
  const c = 'synthetic-web-lifecycle-c'
  const receipts: Array<{ containerId: string }> = []
  const login = (userId: string) => ({ userId, authenticatedAt: clock(), expiresAt: new Date(tick + 600_000) })
  try {
    await db.user.createMany({ data: [a, b, c].map(id => ({ id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'synthetic-only' })) })
    const store = createWebAccountStore(db, async () => true, clock)
    const group = await store.establish(login(a), 900)
    assert.equal(group.code, 'ESTABLISHED')
    if (group.code !== 'ESTABLISHED') throw new Error('fixture setup failed')
    receipts.push(group.actor)
    const view = (generation: number) => ({ containerId: group.actor.containerId, generation: String(generation) })
    assert.equal((await store.admitWrite(group.handle, view(1))).code, 'ADMITTED')
    const unrelated = await store.establish(login(c), 900)
    if (unrelated.code !== 'ESTABLISHED') throw new Error('fixture setup failed')
    receipts.push(unrelated.actor)
    assert.equal((await store.admitWrite(unrelated.handle, view(1))).code, 'STALE_ACCOUNT_VIEW')
    assert.equal((await store.remove(unrelated.handle, view(1), 'all')).code, 'STALE_ACCOUNT_VIEW')
    const results = await Promise.all([b,c].map(userId => store.addOrReverify(group.handle, view(1), login(userId), 2)))
    assert.equal(results.filter(x => x.code === 'SAVED').length, 1)
    assert.equal(results.filter(x => x.code === 'STALE_ACCOUNT_VIEW').length, 1)
    const active = results.find(x => x.code === 'SAVED')
    if (!active || active.code !== 'SAVED') throw new Error('parallel fixture setup failed')
    const state = await store.list(group.handle)
    assert.equal(state?.container.activeSlotId, active.actor.slotId)
    assert.deepEqual(state?.slots.map(x => [x.user.id, x.isValid]), [[active.actor.userId, true], [a, true]])
    assert.equal((await store.addOrReverify(group.handle, view(2), login(a), 2, active.actor.slotId)).code, 'SLOT_NOT_AVAILABLE')
    const notSaved = active.actor.userId === b ? c : b
    assert.equal((await store.addOrReverify(group.handle, view(2), login(notSaved), 2)).code, 'LIMIT_REACHED')
    tick += 100
    const refreshed = await store.addOrReverify(group.handle, view(2), login(active.actor.userId), 2)
    if (refreshed.code !== 'SAVED') throw new Error('expected already saved slot')
    assert.equal(refreshed.actor.slotId, active.actor.slotId)
    assert.equal(refreshed.actor.generation, 3)
    const old = login(active.actor.userId)
    tick += 100
    const removed = await store.remove(group.handle, view(3), 'active')
    assert.deepEqual(removed, { code: 'REMOVED', activeSlotId: null, generation: 4 })
    assert.deepEqual(await store.resolveRecovery(group.handle), { containerId: group.actor.containerId, generation: 4 })
    assert.equal(await store.resolve(group.handle), null)
    assert.equal((await store.addOrReverify(group.handle, view(4), login(notSaved), 2)).code, 'AUTH_REQUIRED')
    assert.equal((await store.switch(group.handle, view(4), group.actor.slotId)).code, 'SWITCHED')
    assert.equal((await store.addOrReverify(group.handle, view(5), old, 2)).code, 'REAUTH_REQUIRED')
    tick += 1
    assert.equal((await store.addOrReverify(group.handle, view(5), login(active.actor.userId), 2)).code, 'SAVED')
    assert.equal((await store.remove(group.handle, view(6), 'all')).code, 'LOGGED_OUT')
    assert.equal(await store.resolve(group.handle), null)
    assert.equal((await store.resolve(unrelated.handle))?.userId, c)
    tick = start + 900_000
    assert.equal(await store.resolve(unrelated.handle), null)
    assert.equal(await store.resolveRecovery(unrelated.handle), null)
    assert.deepEqual(await store.resolveDocument(unrelated.handle),{kind:'invalid'})
  } finally {
    await db.webAccountContainer.deleteMany({ where: { id: { in: receipts.map(x => x.containerId) } } })
    await db.user.deleteMany({ where: { id: { in: [a, b, c] } } })
    await db.$disconnect()
  }
})

test('eight simultaneous enrollment attempts converge into one browser group, and old proof cannot reopen a changed or revoked group', {skip:!isolated,timeout:45000},async()=>{
  const db=new PrismaClient({datasources:{db:{url}}})
  const now=new Date('2098-04-01T00:00:00Z')
  const a='synthetic-enrollment-a',b='synthetic-enrollment-b'
  const proof={userId:a,authenticatedAt:now,expiresAt:new Date(now.getTime()+600000),sessionNonce:'00000000-0000-4000-8000-000000000001'}
  const handle=deriveWebAccountEnrollmentHandle(proof,'https://ecfc.fans','fixture-only-secret-0123456789abcdef')!
  const digest=digestWebAccountHandle(handle)!
  try {
    await db.user.createMany({data:[a,b].map(id=>({id,username:id,usernameNormalized:id,nickname:id,passwordHash:'synthetic-only'}))})
    const store=createWebAccountStore(db,async()=>true,()=>now)
    const results=await Promise.all(Array.from({length:8},()=>store.establish(proof,900,handle)))
    assert.equal(results.filter(result=>result.code==='ESTABLISHED').length,8)
    const success=results[0]
    if(success.code!=='ESTABLISHED')throw Error('missing initial group')
    for(const result of results){assert.equal(result.code,'ESTABLISHED');if(result.code==='ESTABLISHED'){assert.equal(result.handle,handle);assert.deepEqual(result.actor,success.actor);assert.equal(result.expiresAt.getTime(),success.expiresAt.getTime())}}
    assert.equal(await db.webAccountContainer.count({where:{handleDigest:digest}}),1)
    assert.equal(await db.webAccountSlot.count({where:{containerId:success.actor.containerId}}),1)
    const added=await store.addOrReverify(handle,{containerId:success.actor.containerId,generation:'1'},{...proof,userId:b},5)
    assert.equal(added.code,'SAVED')
    assert.equal((await store.establish(proof,900,handle)).code,'STALE_ACCOUNT_VIEW')
    assert.equal((await store.remove(handle,{containerId:success.actor.containerId,generation:'2'},'all')).code,'LOGGED_OUT')
    assert.equal((await store.establish(proof,900,handle)).code,'STALE_ACCOUNT_VIEW')
    assert.equal(await store.resolve(handle),null)
  }finally{await db.webAccountContainer.deleteMany({where:{handleDigest:digest}});await db.user.deleteMany({where:{id:{in:[a,b]}}});await db.$disconnect()}
})


test('member renewal is bounded, single-winner, active-slot-only and never revives expired sessions', {skip:!isolated,timeout:45000},async()=>{
  const db=new PrismaClient({datasources:{db:{url}}})
  const day=86400000, start=new Date('2098-05-01T00:00:00Z').getTime()
  let tick=start
  const clock=()=>new Date(tick)
  const a='synthetic-renew-a',b='synthetic-renew-b',admin='synthetic-renew-admin'
  const policy={memberSeconds:30*86400,absoluteSeconds:90*86400,renewWithinSeconds:15*86400,retentionSeconds:90*86400,browserSeconds:400*86400}
  const login=(userId:string,days=30)=>({userId,authenticatedAt:clock(),expiresAt:new Date(tick+days*day)})
  let containerId:string|undefined
  try{
    await db.user.createMany({data:[a,b,admin].map(id=>({id,username:id,usernameNormalized:id,nickname:id,passwordHash:'synthetic-only'}))})
    const store=createWebAccountStore(db,async()=>true,clock)
    const group=await store.establish(login(a),policy.retentionSeconds,undefined,policy.browserSeconds)
    if(group.code!=='ESTABLISHED')throw Error('fixture failed')
    containerId=group.actor.containerId
    assert.equal(group.cookieExpiresAt.getTime(),start+400*day)
    const view=(generation:number)=>({containerId:containerId!,generation:String(generation)})
    const canRenew=async(_tx:unknown,slot:{userId:string})=>slot.userId!==admin
    assert.equal((await store.renewActive(group.handle,view(1),policy,canRenew)).code,'UNCHANGED')
    tick=start+20*day
    const concurrent=await Promise.all(Array.from({length:8},()=>store.renewActive(group.handle,view(1),policy,canRenew)))
    assert.equal(concurrent.filter(x=>x.code==='RENEWED').length,1);assert.equal(concurrent.filter(x=>x.code==='UNCHANGED').length,7)
    assert.equal(await db.accountSecurityLog.count({where:{userId:a,action:'WEB_ACCOUNT_RENEW'}}),1)
    const aSlot=await db.webAccountSlot.findUniqueOrThrow({where:{id:group.actor.slotId}})
    assert.equal(aSlot.expiresAt.getTime(),start+50*day);assert.equal(aSlot.authenticatedAt.getTime(),start)
    assert.equal((await store.resolve(group.handle))?.generation,1)
    tick=start+25*day
    const added=await store.addOrReverify(group.handle,view(1),login(b),5,undefined,policy)
    if(added.code!=='SAVED')throw Error('fixture b failed')
    assert.equal((await store.renewActive(group.handle,view(1),policy,canRenew)).code,'STALE_ACCOUNT_VIEW')
    tick=start+41*day
    assert.equal((await store.renewActive(group.handle,view(2),policy,canRenew)).code,'RENEWED')
    assert.equal((await db.webAccountSlot.findUniqueOrThrow({where:{id:group.actor.slotId}})).expiresAt.getTime(),start+50*day)
    assert.equal((await db.webAccountSlot.findUniqueOrThrow({where:{id:added.actor.slotId}})).expiresAt.getTime(),start+71*day)
    assert.equal((await store.switch(group.handle,view(2),group.actor.slotId)).code,'SWITCHED')
    assert.equal((await store.renewActive(group.handle,view(3),policy,canRenew)).code,'RENEWED')
    tick=start+60*day
    assert.equal((await store.renewActive(group.handle,view(3),policy,canRenew)).code,'RENEWED')
    tick=start+80*day
    assert.equal((await store.renewActive(group.handle,view(3),policy,canRenew)).code,'UNCHANGED')
    assert.equal((await db.webAccountSlot.findUniqueOrThrow({where:{id:group.actor.slotId}})).expiresAt.getTime(),start+90*day)
    const adm=await store.addOrReverify(group.handle,view(3),login(admin,1),5,undefined,policy)
    if(adm.code!=='SAVED')throw Error('fixture administrator failed')
    assert.equal((await store.renewActive(group.handle,view(4),policy,canRenew)).code,'UNCHANGED')
    tick=start+81*day
    assert.equal((await store.renewActive(group.handle,view(4),policy,canRenew)).code,'REAUTH_REQUIRED')
    assert.deepEqual(await store.resolveDocument(group.handle),{kind:'recovery',view:{containerId,generation:4}})
    assert.equal((await store.switch(group.handle,view(4),group.actor.slotId)).code,'SWITCHED')
    tick=start+90*day
    assert.equal((await store.renewActive(group.handle,view(5),policy,canRenew)).code,'REAUTH_REQUIRED')
    const renewed=await store.addOrReverify(group.handle,view(5),login(b),5,added.actor.slotId,policy)
    if(renewed.code!=='SAVED')throw Error('re verification failed')
    assert.equal((await db.webAccountSlot.findUniqueOrThrow({where:{id:added.actor.slotId}})).expiresAt.getTime(),start+120*day)
    assert.ok((await db.webAccountContainer.findUniqueOrThrow({where:{id:containerId}})).expiresAt.getTime()>start+90*day)
    assert.equal((await store.remove(group.handle,view(6),'all')).code,'LOGGED_OUT')
    assert.equal(await db.accountSecurityLog.count({where:{userId:{in:[a,b,admin]},action:'WEB_ACCOUNT_LOGOUT_ALL'}}),3)
  }finally{if(containerId)await db.webAccountContainer.delete({where:{id:containerId}});await db.user.deleteMany({where:{id:{in:[a,b,admin]}}});await db.$disconnect()}
})


test('real member privileges, administrator role mutation and password revocation cannot inherit a prior saved login', {skip:!isolated,timeout:45000},async()=>{
  const db=new PrismaClient({datasources:{db:{url}}})
  const userId='synthetic-auth-role-change',adminId='synthetic-auth-role-admin'
  const recent=new Date(Date.now()-60_000)
  const proof={userId,authenticatedAt:recent,expiresAt:new Date(Date.now()+3600_000)}
  const priorAdminProof={userId:adminId,authenticatedAt:recent}
  let containerId:string|undefined
  try{
    for(const [id,uid,role] of [[userId,990001,'USER'],[adminId,990002,'ADMIN']] as const) await db.user.create({data:{id,uid,username:id,usernameNormalized:id,nickname:id,passwordHash:'synthetic-only',role,Profile:{create:{displayName:id}}}})
    const store=createWebAccountStore(db,isCurrentWebAccountProof)
    const group=await store.establish(proof,36000)
    if(group.code!=='ESTABLISHED')throw Error('fixture membership failed')
    containerId=group.actor.containerId
    assert.equal(await db.$transaction(tx=>mayRenewWebAccountSlot(tx,proof)),true)
    assert.equal(await db.$transaction(tx=>mayRenewWebAccountSlot(tx,priorAdminProof)),false)
    assert.ok((await webAccountCredentialLifetime(db,userId))!>=(await webAccountCredentialLifetime(db,adminId))!)
    assert.equal(await db.$transaction(tx=>isCurrentWebAccountProof(tx,priorAdminProof)),true)
    await db.user.update({where:{id:userId},data:{role:'ADMIN'}})
    await db.adminAction.create({data:{action:'UPDATE_USER_ROLE',targetUserId:userId,adminId,createdAt:new Date()}})
    assert.equal(await store.resolve(group.handle),null)
    assert.deepEqual(await store.resolveDocument(group.handle),{kind:'recovery',view:{containerId,generation:1}})
    assert.equal(await db.$transaction(tx=>mayRenewWebAccountSlot(tx,proof)),false)
    await db.accountSecurityLog.create({data:{userId:adminId,action:'PASSWORD_RESET_SUCCEEDED',createdAt:new Date()}})
    assert.equal(await db.$transaction(tx=>isCurrentWebAccountProof(tx,priorAdminProof)),false)
  }finally{
    if(containerId)await db.webAccountContainer.delete({where:{id:containerId}})
    await db.adminAction.deleteMany({where:{targetUserId:userId,adminId}})
    await db.user.deleteMany({where:{id:{in:[userId,adminId]}}});await db.$disconnect()
  }
})


test('admin policy optimistic write is persistent and stale revision cannot overwrite it', {skip:!isolated,timeout:45000},async()=>{
  const db=new PrismaClient({datasources:{db:{url}}})
  const key='security.webMultiAccountV1'
  try{
    const original=await getWebAccountAdminConfig(db)
    assert.equal(original.revision,null)
    const initial={...defaultWebAccountAdminConfig(),enabled:false,maxSlots:3}
    assert.equal(await saveWebAccountAdminConfig(db,initial,null),true)
    const saved=await getWebAccountAdminConfig(db)
    assert.deepEqual(saved.config,initial);assert.ok(saved.revision)
    const changes=[{...initial,maxSlots:4},{...initial,maxSlots:5}]
    const parallel=await Promise.all(changes.map(config=>saveWebAccountAdminConfig(db,config,saved.revision)))
    assert.equal(parallel.filter(Boolean).length,1)
    assert.deepEqual((await getWebAccountAdminConfig(db)).config,changes[parallel.indexOf(true)])
    assert.equal(await saveWebAccountAdminConfig(db,initial,saved.revision),false)
  }finally{await db.siteSetting.deleteMany({where:{key}});await db.$disconnect()}
})

test('30-day persisted member/admin policy distinguishes time and security revocation without reviving inactive slots', {skip:!isolated,timeout:45000}, async () => {
  const db=new PrismaClient({datasources:{db:{url}}})
  const day=86400000, start=Date.now()-5000
  let tick=start
  const clock=()=>new Date(tick)
  const a='synthetic-expiry-clarity-a',b='synthetic-expiry-clarity-b',c='synthetic-expiry-clarity-c',d='synthetic-expiry-clarity-d'
  const ids=[a,b,c,d]
  const configured={memberSeconds:30*86400,adminSeconds:30*86400}
  const renewal={...configured,absoluteSeconds:90*86400,renewWithinSeconds:15*86400,retentionSeconds:90*86400,browserSeconds:400*86400}
  let containerId:string|undefined
  try {
    for(const [id,uid,role] of [[a,990011,'USER'],[b,990012,'ADMIN'],[c,990013,'USER'],[d,990014,'USER']] as const) {
      await db.user.create({data:{id,uid,username:id,usernameNormalized:id,nickname:id,passwordHash:'synthetic-only',status:'ACTIVE',role,Profile:{create:{displayName:id}}}})
    }
    const login=async(userId:string,auth=start)=>{
      const seconds=await webAccountCredentialLifetime(db,userId,configured)
      assert.equal(seconds,30*86400)
      return {userId,authenticatedAt:new Date(auth),expiresAt:new Date(auth+seconds!*1000)}
    }
    const store=createWebAccountStore(db,isCurrentWebAccountProof,clock)
    const group=await store.establish(await login(a),renewal.retentionSeconds,undefined,renewal.browserSeconds)
    if(group.code!=='ESTABLISHED')throw Error('fixture establishment failed')
    containerId=group.actor.containerId
    const view=(generation:number)=>({containerId:group.actor.containerId,generation:String(generation)})
    const sB=await store.addOrReverify(group.handle,view(group.actor.generation),await login(b),5,undefined,renewal)
    if(sB.code!=='SAVED')throw Error('admin fixture failed')
    const sC=await store.addOrReverify(group.handle,view(sB.actor.generation),await login(c,start-2*day),5,undefined,renewal)
    if(sC.code!=='SAVED')throw Error('old fixture failed')
    const sD=await store.addOrReverify(group.handle,view(sC.actor.generation),await login(d),5,undefined,renewal)
    if(sD.code!=='SAVED')throw Error('password fixture failed')
    const main=await store.switch(group.handle,view(sD.actor.generation),group.actor.slotId)
    if(main.code!=='SWITCHED')throw Error('fixture could not return to current')
    tick=start+27*day
    let listed=await store.list(group.handle)
    assert.ok(listed)
    assert.equal(listed.slots.length,4)
    assert.ok(listed.slots.every(slot=>slot.isValid && slot.expiryReason===undefined))
    assert.equal(listed.slots.find(slot=>slot.id===sB.actor.slotId)?.expiresAt.getTime(),start+30*day)
    // A subsequent authorization/password change invalidates that account only.
    await db.adminAction.create({data:{action:'UPDATE_USER_ROLE',targetUserId:b,adminId:a,createdAt:new Date(start+1000)}})
    await db.accountSecurityLog.create({data:{userId:d,action:'PASSWORD_CHANGED_WITH_CURRENT_PASSWORD',createdAt:new Date(start+1000)}})
    tick=start+29*day
    listed=await store.list(group.handle)
    assert.ok(listed)
    assert.equal(listed.slots.find(slot=>slot.id===group.actor.slotId)?.isValid,true)
    for(const slotId of [sB.actor.slotId,sD.actor.slotId]) {
      const slot: NonNullable<Awaited<ReturnType<typeof store.list>>>['slots'][number] | undefined=listed.slots.find(entry=>entry.id===slotId)
      assert.equal(slot?.isValid,false)
      assert.equal(slot?.expiryReason,'SECURITY')
      assert.ok(slot!.expiresAt.getTime()>tick)
      assert.equal((await store.switch(group.handle,view(main.actor.generation),slotId)).code,'REAUTH_REQUIRED')
    }
    const expired=listed.slots.find(slot=>slot.id===sC.actor.slotId)
    assert.equal(expired?.isValid,false)
    assert.equal(expired?.expiryReason,'TIME')
    assert.equal((await store.switch(group.handle,view(main.actor.generation),sC.actor.slotId)).code,'REAUTH_REQUIRED')
    const before=await db.webAccountSlot.findMany({where:{id:{in:[sB.actor.slotId,sC.actor.slotId,sD.actor.slotId]}},select:{id:true,authenticatedAt:true,expiresAt:true},orderBy:{id:'asc'}})
    const renewed=await store.renewActive(group.handle,view(main.actor.generation),renewal,mayRenewWebAccountSlot)
    assert.equal(renewed.code,'RENEWED')
    assert.deepEqual(await db.webAccountSlot.findMany({where:{id:{in:[sB.actor.slotId,sC.actor.slotId,sD.actor.slotId]}},select:{id:true,authenticatedAt:true,expiresAt:true},orderBy:{id:'asc'}}),before)
    assert.equal((await store.resolve(group.handle))?.userId,a)
    const failingStore=createWebAccountStore(db,async()=>{throw Error('synthetic identity database unavailable')},clock)
    await assert.rejects(failingStore.list(group.handle),/synthetic identity database unavailable/)
    assert.equal((await store.resolve(group.handle))?.userId,a)
  } finally {
    if(containerId)await db.webAccountContainer.delete({where:{id:containerId}})
    await db.adminAction.deleteMany({where:{targetUserId:{in:ids},adminId:a}})
    await db.accountSecurityLog.deleteMany({where:{userId:{in:ids}}})
    await db.user.deleteMany({where:{id:{in:ids}}})
    await db.$disconnect()
  }
})
