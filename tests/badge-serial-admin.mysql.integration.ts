import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { grantBadgeWithTransaction, getBadgeDetailForUser, getBadgeExhibitionGallery } from '@/lib/badge-service'
import { inspectBadgeSerialSlot, manageBadgeSerial, loadBadgeEdition, setBadgeSerialEnabled } from '@/lib/badge-serial-admin'

test('isolated MySQL protected corrections: compare-and-set, acquisition display follows exchanged numbers, recall and toggle preserve ownership', {skip:process.env.ANGEL_GIFT_HTTP_MYSQL_QA!=='1',timeout:120000}, async t=>{
 const db=new URL(process.env.DATABASE_URL||'');assert.equal(db.hostname,'127.0.0.1');assert.equal(db.port,'33437');assert.equal(db.pathname,'/ecfc_angel_gift_qa')
 t.after(()=>prisma.$disconnect())
 const tag='serial-correction-'+randomUUID()
 const users=await Promise.all([0,1,2,3].map(i=>prisma.user.create({data:{username:tag+i,usernameNormalized:tag+i,nickname:tag+i,passwordHash:'fixture',points:100,status:'ACTIVE',...(i===0?{role:'SUPER_ADMIN' as const}:{})}})))
 const [admin,a,b,c]=users
 const badge=await prisma.badge.create({data:{name:tag,slug:tag,code:tag,isActive:true,isEnabled:true}})
 const edition=await prisma.badgeSerialEdition.create({data:{badgeId:badge.id,enabled:true,kind:'LIMITED',total:4,digits:3,method:'SEQUENTIAL'}})
 await prisma.badgeSerialSlot.create({data:{badgeId:badge.id,serial:4,reservedAt:new Date()}})
 const times=[new Date('2026-01-01T01:00:00Z'),new Date('2026-01-02T01:00:00Z'),new Date('2026-01-03T01:00:00Z')]
 for(let i=0;i<3;i++) await prisma.$transaction(tx=>grantBadgeWithTransaction(tx,{userId:users[i+1].id,badgeId:badge.id,sourceType:'ADMIN',actorId:admin.id,availabilityMode:'ADMIN_MANUAL',grantKey:tag+i,specifiedSerial:i+1,obtainedAt:times[i]}))
 const old=await prisma.userBadge.findMany({where:{badgeId:badge.id},select:{id:true,userId:true,obtainedAt:true,awardedAt:true}})
 const cRow=old.find(r=>r.userId===c.id)!
 await prisma.userBadge.update({where:{id:cRow.id},data:{status:'REVOKED',revokedAt:new Date(),activeKey:null}})
 const get=async()=>loadBadgeEdition(badge.id)
 assert.equal((await get())?.counts.activeOwners,2);assert.equal((await get())?.counts.issued,3);assert.equal((await get())?.counts.inactiveIssued,1)
 const read=(n:number)=>inspectBadgeSerialSlot(badge.id,n)
 const input={action:'SWAP_NUMBERS' as const,source:1,target:2,sourceVersion:(await read(1)).revision,targetVersion:(await read(2)).revision,reason:'isolated exchange QA'}
 const swapped=await Promise.allSettled([manageBadgeSerial(badge.id,admin.id,input),manageBadgeSerial(badge.id,admin.id,input)])
 assert.equal(swapped.filter(r=>r.status==='fulfilled').length,1)
 assert.equal((await read(1)).uid,b.uid);assert.equal((await read(2)).uid,a.uid)
 assert.equal((await getBadgeDetailForUser(a.id,badge.id))?.serialEdition?.text,'002 / 4')
 assert.equal((await getBadgeDetailForUser(a.id,badge.id))?.obtainedAt,times[1].toISOString())
 assert.equal((await getBadgeDetailForUser(b.id,badge.id))?.obtainedAt,times[0].toISOString())
 assert.equal((await getBadgeExhibitionGallery(a.id)).items.find(x=>x.id===badge.id)?.obtainedAt,times[1].toISOString())
 await assert.rejects(manageBadgeSerial(badge.id,admin.id,{...input,action:'CHANGE_NUMBER',sourceVersion:(await read(1)).revision,targetVersion:(await read(2)).revision}),/已发行/)
 await manageBadgeSerial(badge.id,admin.id,{action:'CHANGE_NUMBER',source:2,target:4,sourceVersion:(await read(2)).revision,targetVersion:(await read(4)).revision,reason:'isolated reserved number QA'})
 assert.equal((await read(2)).state,'FREE');assert.equal((await read(4)).uid,a.uid);assert.equal((await read(4)).firstObtainedAt?.toISOString(),times[1].toISOString())
 await manageBadgeSerial(badge.id,admin.id,{action:'RECALL_NUMBER',source:3,sourceVersion:(await read(3)).revision,reason:'isolated recall revoked QA'})
 assert.equal((await read(3)).state,'FREE')
 await manageBadgeSerial(badge.id,admin.id,{action:'RECALL_NUMBER',source:4,sourceVersion:(await read(4)).revision,reason:'isolated recall active QA'})
 assert.equal((await get())?.counts.activeOwners,2);assert.equal((await get())?.counts.activeUnnumbered,1)
 assert.equal((await getBadgeDetailForUser(a.id,badge.id))?.serialEdition,undefined)
 const updated=await setBadgeSerialEnabled(badge.id,admin.id,false,edition.updatedAt.toISOString())
 assert.equal((await getBadgeDetailForUser(b.id,badge.id))?.serialEdition,undefined)
 assert.equal((await getBadgeDetailForUser(b.id,badge.id))?.obtainedAt,times[0].toISOString())
 assert.equal((await getBadgeExhibitionGallery(b.id)).items.find(x=>x.id===badge.id)?.serialEdition,undefined)
 await setBadgeSerialEnabled(badge.id,admin.id,true,updated.updatedAt.toISOString())
 assert.equal((await getBadgeDetailForUser(b.id,badge.id))?.serialEdition?.text,'001 / 4')
 const raw=await prisma.userBadge.findMany({where:{badgeId:badge.id},select:{id:true,userId:true,obtainedAt:true,awardedAt:true}})
 assert.deepEqual(raw.sort((a,b)=>a.id.localeCompare(b.id)),old.sort((a,b)=>a.id.localeCompare(b.id)))
 for(const user of users)assert.equal((await prisma.user.findUniqueOrThrow({where:{id:user.id},select:{points:true}})).points,100)
 assert.equal(await prisma.adminActionLog.count({where:{adminId:admin.id,action:{in:['BADGE_SERIAL_SWAP_NUMBERS','BADGE_SERIAL_CHANGE_NUMBER','BADGE_SERIAL_RECALL_NUMBER']}}}),4)
})
