import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { builtinDecorationAssets } from '../lib/site-decoration'

const database = process.env.DECORATION_TEST_DATABASE_URL
const isolated = database ? new URL(database) : null
if (isolated && (isolated.protocol !== 'mysql:' || isolated.hostname !== '127.0.0.1' || isolated.pathname !== '/ecfc_decoration_qa')) {
  throw new Error('Seasonal decoration integration tests require the isolated loopback QA database')
}

async function verifyRealNextPublicDecoration(packId: string) {
  // Never open a second server outside the existing disposable database fixture.
  assert.ok(isolated && database)
  const portReservation = createServer()
  portReservation.listen(0, '127.0.0.1')
  await once(portReservation, 'listening')
  const address = portReservation.address()
  assert.ok(address && typeof address === 'object')
  await new Promise<void>((resolve, reject) => portReservation.close(error => error ? reject(error) : resolve()))
  const origin = 'http://127.0.0.1:' + address.port
  const child = spawn(process.execPath, ['--max-old-space-size=1536','node_modules/next/dist/bin/next','dev',
    '--hostname','127.0.0.1','--port',String(address.port)], {
    stdio:['ignore','pipe','pipe'], detached:process.platform!=='win32',
    env:{...process.env, NODE_ENV:'development', DATABASE_URL:database, JWT_SECRET:'isolated-seasonal-middleware-test-only', NEXT_TELEMETRY_DISABLED:'1'},
  })
  let logs = ''
  let spawnError: Error | null = null
  child.once('error', error => { spawnError = error })
  for (const stream of [child.stdout,child.stderr]) stream.on('data', chunk => { logs = (logs + String(chunk)).slice(-9000) })
  try {
    const deadline = Date.now()+90_000
    let manifest: Response | undefined
    for (; Date.now()<deadline && child.exitCode===null && !spawnError; ) {
      manifest = await fetch(origin+'/api/site-decoration', { credentials:'omit', signal:AbortSignal.timeout(30_000) }).catch(()=>undefined)
      if (manifest) break
      await new Promise(resolve=>setTimeout(resolve,350))
    }
    assert.ok(manifest, 'Actual local Next start failed. ' + String(spawnError ?? '') + '\n' + logs)
    assert.equal(manifest.status,200,'Cookie-free HTTP goes through real Next middleware')
    assert.match(manifest.headers.get('cache-control')??'',/no-store/)
    assert.equal(manifest.headers.has('set-cookie'),false)
    const snapshot = await manifest.json()
    assert.equal(snapshot.activePack.id,packId)
    assert.doesNotMatch(JSON.stringify(snapshot),/userIds|ALLOWLIST|selectedAt/)
    const head = await fetch(origin+'/api/site-decoration',{method:'HEAD',credentials:'omit'})
    assert.equal(head.status,200)
    assert.equal(await head.text(),'')
    const manifestAssets = new Map<string,string>(snapshot.assets.map((asset:{id:string;url:string})=>[asset.id,asset.url]))
    const verifySvg=async (url:string)=>{
      const art=await fetch(origin+url,{credentials:'omit',redirect:'manual'})
      assert.equal(art.status,200,url)
      assert.match(art.headers.get('content-type')??'',/image\/svg\+xml/,url)
      assert.match(await art.text(),/<svg\b/,url)
    }
    // The public API sends only placements/cover assets in the currently rendered pack.
    for(const id of ['christmas-v4-wood','christmas-v4-top-snow','christmas-v4-pine','christmas-v4-bow','christmas-v4-dock','christmas-v4-bottom-snow','christmas-v6-cap','christmas-v9-panel-top'] as const){
      const url=manifestAssets.get(id)
      assert.ok(url,'Active Christmas placement missing from public manifest: '+id)
      assert.equal(url,builtinDecorationAssets[id],id)
      await verifySvg(url)
    }
    // The shell and Activity trim derive these companions after resolving the placement
    // marker. The exact registered paths must be public, not added to the manifest.
    for(const id of [
      'christmas-v4-pine-glints','christmas-v4-icon-home','christmas-v4-icon-plaza','christmas-v4-icon-center','christmas-v4-icon-music','christmas-v4-icon-me',
      'christmas-v4-shun-hat','christmas-v4-shun-paper','christmas-v4-shun-slope','christmas-v4-shun-flake',
      'christmas-v9-nav-home','christmas-v9-nav-plaza','christmas-v9-nav-center','christmas-v9-nav-music','christmas-v9-nav-me',
      'christmas-v12-left-lights','christmas-v16-dock-pine-left','christmas-v16-dock-pine-right',
    ] as const){
      assert.equal(manifestAssets.has(id),false,'Derived companion does not belong to the active manifest: '+id)
      await verifySvg(builtinDecorationAssets[id])
    }
    for (const path of ['/api/profile/decoration','/api/admin/decoration','/api/site-decoration/not-public']) {
      const denied=await fetch(origin+path,{credentials:'omit',redirect:'manual'})
      assert.equal(denied.status,401,path)
    }
    const deniedWrite=await fetch(origin+'/api/site-decoration',{method:'PATCH',credentials:'omit',redirect:'manual'})
    assert.equal(deniedWrite.status,401)
  } finally {
    if(child.pid && child.exitCode===null){
      try { if(process.platform==='win32') child.kill('SIGTERM'); else process.kill(-child.pid,'SIGTERM') } catch {}
    }
  }
}

test('additive migration, independent accounts, eligibility, CAS, lifecycle, audit and expiry on isolated MySQL', { skip: !isolated }, async () => {
  process.env.DATABASE_URL = database!
  const { prisma } = await import('../lib/prisma')
  const { changeDecorationAdmin, DecorationError, readDecorationAdmin, readDecorationSnapshot, readSitewideDecoration, registerDecorationAsset, saveDecorationPreference } =
    await import('../lib/site-decoration-server')
  const { defaultDecorationPreference } = await import('../lib/site-decoration')
  const { christmasDecorationDraft } = await import('../lib/site-decoration-christmas')
  const suffix = randomUUID().slice(0, 8)
  const a = 'decoration-a-' + suffix, b = 'decoration-b-' + suffix, admin = 'decoration-admin-' + suffix
  const secondAdmin = 'decoration-editor-' + suffix
  const priorRow = 'decoration-old-' + suffix
  const now = Date.now()
  const pack = {
    ...christmasDecorationDraft(), id: 'qa-' + suffix,
    startsAt: new Date(now - 3_600_000).toISOString(), endsAt: new Date(now + 3_600_000).toISOString(),
    eligibility: { type: 'ALLOWLIST' as const, userIds: [a] },
    endBehavior: 'CONTINUE' as const,
  }
  const rejectStatus = (status: number) => (error: unknown) => error instanceof DecorationError && error.status === status
  try {
    for (const id of [a, b, admin, secondAdmin]) await prisma.user.create({ data: {
      id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'isolated-test-only',
      Profile: { create: { displayName: id } },
    } })
    await prisma.$executeRaw`INSERT INTO UserDisplayPreference (id, userId, dailyPrescriptionTheme, entertainmentTheme, createdAt, updatedAt)
      VALUES (${priorRow}, ${a}, 'CLINIC_MINIMAL', '#ab12ef', NOW(3), NOW(3))`
    const migration = readFileSync('prisma/migrations/20261209070000_add_site_decoration_preference/migration.sql', 'utf8')
      .split(/\r?\n/).filter((line) => !line.startsWith('--')).join('\n').trim()
    assert.equal(migration, 'ALTER TABLE `UserDisplayPreference` ADD COLUMN `decoration` JSON NULL;')
    await prisma.$executeRawUnsafe(migration) // Exact allowlisted additive DDL; isolated loopback QA schema only.
    assert.equal((await prisma.userDisplayPreference.findUniqueOrThrow({ where: { userId: a } })).decoration, null)
    assert.equal((await readDecorationSnapshot(a)).activePack, null)

    const runtimeKey = 'site.decoration.runtime'
    assert.equal(await prisma.siteSetting.count({ where: { key: runtimeKey } }), 0)
    const simultaneous = await Promise.allSettled([
      changeDecorationAdmin(admin, { action: 'SAVE', pack, revision: 0 }),
      changeDecorationAdmin(secondAdmin, { action: 'SAVE', pack, revision: 0 }),
    ])
    assert.equal(simultaneous.filter((result) => result.status === 'fulfilled').length, 1)
    const rejected = simultaneous.find((result) => result.status === 'rejected')
    assert.ok(rejected && rejectStatus(409)(rejected.reason))
    const draft = (await readDecorationAdmin()).packs.filter(({ id }) => id === pack.id)
    assert.deepEqual(draft.map(({ status, revision }) => ({ status, revision })), [{ status: 'DRAFT', revision: 1 }])
    assert.equal(await prisma.siteSetting.count({ where: { key: runtimeKey } }), 1)
    const actors = { in: [admin, secondAdmin] }
    assert.equal(await prisma.adminActionLog.count({ where: { adminId: actors, action: 'site_decoration_save' } }), 1)
    await assert.rejects(changeDecorationAdmin('no-admin-row-' + suffix, {
      action: 'SAVE', pack: { ...pack, id: 'rollback-' + suffix }, revision: 0,
    }), (error: unknown) => Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'P2003'))
    assert.equal(await prisma.siteSetting.count({ where: { key: 'site.decoration.pack.rollback-' + suffix } }), 0)
    assert.equal(await prisma.adminActionLog.count({ where: { adminId: actors, action: 'site_decoration_save' } }), 1)
    await assert.rejects(changeDecorationAdmin(admin, { action: 'SET_DEFAULT', id: pack.id, revision: 0 }), rejectStatus(400))
    await changeDecorationAdmin(admin, { action: 'PUBLISH', id: pack.id, revision: 1 })
    await assert.rejects(changeDecorationAdmin(admin, { action:'SET_DEFAULT', id:pack.id, revision:0 }), rejectStatus(400))
    const stockV2Mobile={assetId:'christmas-v2-nav',width:520,height:21,scale:1,x:0,y:0,opacity:.92,layer:'EDGE',animation:'TWINKLE',devices:['MOBILE'],schemes:['DAY','MIDNIGHT'],category:'LIGHTS'} as NonNullable<typeof pack.slots['mobile-topbar']>[number]
    const official = { ...pack, id:'merry-christmas', name:'官方名称', eligibility:{type:'PUBLIC' as const},slots:{...pack.slots,'mobile-topbar':[stockV2Mobile]} }
    await changeDecorationAdmin(admin,{action:'SAVE',pack:official,revision:0})
    await changeDecorationAdmin(admin,{action:'PUBLISH',id:official.id,revision:1})
    const assetA = 'asset-' + randomUUID().replaceAll('-', '')
    const assetB = 'asset-' + randomUUID().replaceAll('-', '')
    const warm = await Promise.allSettled([
      changeDecorationAdmin(admin, { action: 'SET_DEFAULT', id: official.id, revision: 0 }),
      changeDecorationAdmin(secondAdmin, { action: 'SET_DEFAULT', id: official.id, revision: 0 }),
      registerDecorationAsset(admin, assetA, 40, 20),
      registerDecorationAsset(secondAdmin, assetB, 20, 40),
    ])
    const defaultWinners = warm.slice(0, 2).filter((result) => result.status === 'fulfilled')
    const defaultConflict = warm.slice(0, 2).find((result) => result.status === 'rejected')
    assert.equal(defaultWinners.length, 1)
    assert.ok(defaultConflict && rejectStatus(409)(defaultConflict.reason))
    assert.ok(warm.slice(2).every(({ status }) => status === 'fulfilled'))
    const warmState = await readDecorationAdmin()
    assert.deepEqual(warmState.runtime, { defaultPackId: official.id, revision: 1 })
    assert.equal(warmState.assets.filter(({ id }) => id === assetA || id === assetB).length, 2)
    assert.equal(await prisma.adminActionLog.count({ where: { adminId: actors, action: 'site_decoration_set_default' } }), 1)
    assert.equal(await prisma.adminActionLog.count({ where: { adminId: actors, action: 'site_decoration_upload_asset' } }), 2)
    const scoped = await readDecorationSnapshot(a)
    assert.equal(scoped.activePack?.id, official.id)
    assert.equal(scoped.availablePacks.length, 2)
    assert.ok(scoped.nextBoundaryAt)
    assert.doesNotMatch(JSON.stringify(scoped), /userIds|ALLOWLIST/)
    assert.deepEqual((await readDecorationSnapshot(b)).availablePacks.map(row=>row.id), [official.id])
    const publicRoute = await import('../app/api/site-decoration/route')
    const snapshot = await (await publicRoute.GET()).json()
    assert.equal(snapshot.activePack.id,official.id)
    assert.equal(snapshot.activePack.slots['mobile-topbar'][2].assetId,'christmas-v4-pine')
    assert.deepEqual((await readDecorationAdmin()).packs.find(row=>row.id===official.id)?.slots['mobile-topbar'],[stockV2Mobile])
    await verifyRealNextPublicDecoration(official.id)
    const shared = await Promise.all(Array.from({length:20},()=>readSitewideDecoration()))
    assert.ok(shared.every(value=>value===shared[0] && value.activePack?.id===official.id))
    assert.deepEqual(snapshot.availablePacks,[])
    assert.doesNotMatch(JSON.stringify(snapshot), /userIds|ALLOWLIST|selectedAt/)
    assert.equal((await readSitewideDecoration(new Date(now-7_200_000).toISOString())).nextBoundaryAt,official.startsAt)
    assert.equal((await readSitewideDecoration(official.endsAt)).activePack,null)
    await assert.rejects(changeDecorationAdmin(admin,{action:'SAVE',pack:{...official,eligibility:pack.eligibility},revision:2}),rejectStatus(409))
    await changeDecorationAdmin(admin,{action:'APPLY_CHRISTMAS_ART',id:official.id,revision:2})
    await assert.rejects(changeDecorationAdmin(admin,{action:'APPLY_CHRISTMAS_ART',id:official.id,revision:2}),rejectStatus(409))
    const revised = (await readDecorationAdmin()).packs.find(row=>row.id===official.id)!
    assert.deepEqual([revised.startsAt,revised.endsAt,revised.name,revised.status],[official.startsAt,official.endsAt,official.name,'PUBLISHED'])
    assert.equal(revised.slots['desktop-logo']?.[0].assetId,'christmas-v6-cap')
    assert.equal((await readSitewideDecoration()).activePack?.slots['mobile-logo']?.[0].assetId,'christmas-v6-cap')
    assert.equal((await readSitewideDecoration()).activePack?.slots['desktop-topbar']?.[2].assetId,'christmas-v4-pine')
    assert.equal((await readDecorationAdmin()).runtime.revision,2,'editing the active pack advances the same rollout CAS generation')
    await assert.rejects(changeDecorationAdmin(admin,{action:'SET_DEFAULT',id:null,revision:1}),rejectStatus(409))
    await changeDecorationAdmin(admin,{action:'SET_DEFAULT',id:null,revision:2})
    assert.equal((await readSitewideDecoration()).activePack,null)
    await assert.rejects(saveDecorationPreference(b, { ...defaultDecorationPreference, mode: 'PACK', packId: pack.id }), rejectStatus(403))

    const classic = await saveDecorationPreference(a, { ...defaultDecorationPreference, mode: 'CLASSIC', nav: false })
    assert.equal(classic.activePack, null)
    assert.equal((await readDecorationSnapshot(a)).preference.nav, false)
    assert.equal((await readDecorationSnapshot(b)).preference.mode, 'AUTO')
    const selected = await saveDecorationPreference(a, { ...defaultDecorationPreference, mode: 'PACK', packId: pack.id })
    assert.equal(selected.activePack?.id, pack.id)
    assert.equal(selected.preference.mode, 'PACK')
    if (selected.preference.mode !== 'PACK') throw new Error('Expected claimed seasonal selection')
    const retainedSelection = await saveDecorationPreference(a, { ...defaultDecorationPreference, mode: 'PACK', packId: pack.id, snow: false })
    assert.equal(retainedSelection.preference.mode === 'PACK' && retainedSelection.preference.selectedAt, selected.preference.selectedAt)

    // Advance expiry without sleeping: make the selected timestamp before end, and read using the actual server clock.
    const published = (await readDecorationAdmin()).packs.find(({ id }) => id === pack.id)!
    const end = new Date(Date.now() - 1000).toISOString()
    const acquisition = new Date(Date.now() - 60_000).toISOString()
    await prisma.userDisplayPreference.update({ where: { userId: a }, data: {
      decoration: { ...selected.preference, selectedAt: acquisition },
    } })
    await changeDecorationAdmin(admin, { action: 'SAVE', pack: { ...published, endsAt: end }, revision: published.revision })
    assert.equal((await readDecorationSnapshot(a)).activePack?.id, pack.id)
    assert.deepEqual((await readDecorationSnapshot(a)).availablePacks.map(row=>row.id), [official.id])
    await assert.rejects(changeDecorationAdmin(admin, { action: 'UNLIST', id: pack.id, revision: 2 }), rejectStatus(409))
    await changeDecorationAdmin(admin, { action: 'UNLIST', id: pack.id, revision: 3 })
    assert.equal((await readDecorationAdmin()).runtime.defaultPackId, null)
    assert.equal((await readDecorationSnapshot(a)).activePack, null)
    const copy = await changeDecorationAdmin(admin, { action: 'COPY', id: pack.id, revision: 4 })
    assert.ok(copy && copy !== pack.id)
    await changeDecorationAdmin(admin, { action: 'DELETE', id: pack.id, revision: 4 })
    assert.ok(!(await readDecorationAdmin()).packs.some(({ id }) => id === pack.id))
    assert.ok((await readDecorationAdmin()).packs.some(({ id, status }) => id === copy && status === 'DRAFT'))
    const audit = await prisma.adminActionLog.findMany({ where: { adminId: actors }, select: { action: true } })
    for (const action of ['save', 'publish', 'set_default', 'unlist', 'copy', 'delete'])
      assert.ok(audit.some((row) => row.action === 'site_decoration_' + action), action)
    const row = await prisma.userDisplayPreference.findUniqueOrThrow({ where: { userId: a } })
    assert.equal(row.id, priorRow)
    assert.equal(row.dailyPrescriptionTheme, 'CLINIC_MINIMAL')
    assert.equal(row.entertainmentTheme, '#ab12ef')

    // The first simple enable works without anyone creating a draft or uploading artwork.
    const enabledRevision=(await readDecorationAdmin()).runtime.revision
    assert.equal((await readSitewideDecoration()).activePack,null)
    await prisma.siteSetting.delete({where:{key:'site.decoration.pack.merry-christmas'}})
    await changeDecorationAdmin(admin,{action:'ENABLE_OFFICIAL_CHRISTMAS',revision:enabledRevision})
    const green=await readDecorationAdmin()
    assert.equal(green.runtime.defaultPackId,'merry-christmas')
    assert.equal(green.packs.find(row=>row.id==='merry-christmas')?.status,'PUBLISHED')
    assert.equal((await readSitewideDecoration()).activePack?.slots['mobile-bottom-nav']?.[1].assetId,'christmas-v4-bottom-snow')
    await assert.rejects(changeDecorationAdmin(admin,{action:'ENABLE_OFFICIAL_CHRISTMAS',revision:enabledRevision}),rejectStatus(409))
  } finally {
    await prisma.$disconnect()
  }
})
