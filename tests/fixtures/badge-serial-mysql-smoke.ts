
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const url = new URL(process.env.BADGE_SERIAL_TEST_DATABASE_URL ?? 'mysql://invalid')
if (url.protocol !== 'mysql:' || url.hostname !== '127.0.0.1' || url.pathname !== '/badge_fixture' || !url.port) {
  throw new Error('Use only a disposable loopback MySQL database named badge_fixture')
}
process.env.DATABASE_URL = url.toString()
const p = new PrismaClient({ datasourceUrl: url.toString() });
(async()=>{
try {
const { grantBadgeWithTransaction, getBadgeDetailForUser, getBadgeExhibitionGallery } = await import('../../lib/badge-service')
const tag='badgefixture'+Date.now();
const users=await Promise.all(Array.from({length:8},(_,i)=>p.user.create({data:{username:tag+i,usernameNormalized:tag+i,nickname:tag+i,passwordHash:'fixture-not-a-login'}})));
const createBadge=(suffix:string)=>p.badge.create({data:{name:tag+suffix,slug:tag+suffix,code:tag+suffix}});
const standard=await createBadge('ordinary');
const limited=await createBadge('limited');
const timed=await createBadge('timed');
const grant=(userId:string,badgeId:string, grantKey:string)=>p.$transaction(tx=>grantBadgeWithTransaction(tx,{userId,badgeId,sourceType:'TEST',grantKey}),{maxWait:15000,timeout:60000});
await p.badgeSerialEdition.create({data:{badgeId:limited.id,enabled:true,kind:'LIMITED',total:3,digits:3,method:'SEQUENTIAL'}});
await p.badgeSerialSlot.createMany({data:[{badgeId:limited.id,serial:1,reservedAt:new Date()},{badgeId:limited.id,serial:3,reservedAt:new Date()}]});
await grant(users[0].id,standard.id,'ordinary');
assert.equal(await p.userBadge.count({where:{badgeId:standard.id}}),1);
assert.equal(await p.badgeSerialSlot.count({where:{badgeId:standard.id}}),0);
console.log('PASS ordinary grant unchanged');
const outcomes=await Promise.allSettled(users.map(u=>grant(u.id,limited.id,'limited-'+u.id)));
for(const x of outcomes) if(x.status==='rejected') throw x.reason;
const [owned]=await p.userBadge.findMany({where:{badgeId:limited.id}});
assert.ok(owned); assert.equal(await p.userBadge.count({where:{badgeId:limited.id}}),1);
assert.equal(await p.badgeSerialSlot.count({where:{badgeId:limited.id,serial:2,currentUserBadgeId:owned.id}}),1);
assert.equal(await p.badgeSerialSlot.count({where:{badgeId:limited.id,ownerKey:null}}),2);
console.log('PASS 8 concurrent grants, only last public number issued');
await grant(owned.userId,limited.id,'limited-'+owned.userId);
assert.equal(await p.userBadge.count({where:{badgeId:limited.id}}),1);
console.log('PASS replay retains single ownership and serial');
await p.userBadge.delete({where:{id:owned.id}});
assert.equal(await p.badgeSerialSlot.count({where:{badgeId:limited.id,serial:2,currentUserBadgeId:null}}),1);
await grant(owned.userId,limited.id,'regrant');
const slot=await p.badgeSerialSlot.findUniqueOrThrow({where:{badgeId_serial:{badgeId:limited.id,serial:2}}});
assert.ok(slot.currentUserBadgeId && slot.currentUserBadgeId!==owned.id);
console.log('PASS historical serial restores after ownership deletion');
await p.badgeSerialEdition.create({data:{badgeId:timed.id,enabled:true,kind:'TIMED',digits:5,method:'RANDOM'}});
await Promise.all(users.map(u=>grant(u.id,timed.id,'timed-'+u.id)));
assert.equal(await p.userBadge.count({where:{badgeId:timed.id}}),8);
assert.equal(await p.badgeSerialSlot.count({where:{badgeId:timed.id,ownerKey:{not:null}}}),8);
console.log('PASS eight concurrent timed random serials unique');
const ownerDetail=await getBadgeDetailForUser(owned.userId,limited.id);
assert.equal(ownerDetail?.serialEdition?.text,'002 / 3');
const other=users.find(u=>u.id!==owned.userId)!;
const viewerDetail=await getBadgeDetailForUser(other.id,limited.id);
assert.equal(viewerDetail?.serialEdition?.text,'尚未收藏 · 限量 3 枚');
assert.equal((await getBadgeDetailForUser(users[0].id,standard.id))?.serialEdition,undefined);
const gallery=await getBadgeExhibitionGallery(owned.userId);
assert.equal(gallery.items.find(x=>x.id===limited.id)?.serialEdition?.text,'002 / 3');
console.log('PASS detail and exhibition return only authorized edition display data');
const { loadBadgeEdition, saveBadgeEdition } = await import('../../lib/badge-serial-admin')
const configBadge=await createBadge('config')
await grant(users[0].id,configBadge.id,'legacy')
const cfg={enabled:true,kind:'LIMITED' as const,total:1,digits:3,method:'SEQUENTIAL' as const,reserved:[]}
await assert.rejects(saveBadgeEdition(configBadge.id,users[0].id,{...cfg,reserved:[1]}),/发行总量不足/)
await saveBadgeEdition(configBadge.id,users[0].id,cfg)
assert.equal((await loadBadgeEdition(configBadge.id))?.counts.unnumbered,1)
await grant(users[1].id,configBadge.id,'waiting')
assert.equal(await p.userBadge.count({where:{badgeId:configBadge.id}}),1)
assert.equal(await p.adminActionLog.count({where:{adminId:users[0].id,action:'BADGE_SERIAL_EDITION_CONFIGURE'}}),1)
console.log('PASS admin config reserves historical capacity and writes an audit record')
const { backfillBadgeSerialPage, assignHistoricalBadgeSerial, listBadgeSerials } = await import('../../lib/badge-serial-admin')
const history = await createBadge('backfill')
await grant(users[0].id,history.id,'historical-later')
await grant(users[1].id,history.id,'historical-earlier')
await p.userBadge.updateMany({where:{badgeId:history.id,userId:users[0].id},data:{obtainedAt:new Date('2026-01-02T00:00:00Z')}})
await p.userBadge.updateMany({where:{badgeId:history.id,userId:users[1].id},data:{obtainedAt:new Date('2026-01-01T00:00:00Z')}})
const original = await p.userBadge.findMany({where:{badgeId:history.id},orderBy:{obtainedAt:'asc'}})
await saveBadgeEdition(history.id,users[0].id,{...cfg,total:3,reserved:[2]})
const historyPrepared = await p.badgeSerialEdition.findUniqueOrThrow({where:{badgeId:history.id}})
const result = await backfillBadgeSerialPage(history.id,users[0].id,historyPrepared.updatedAt.toISOString())
assert.equal(result.assigned,2)
assert.equal(result.hasMore,false)
assert.deepEqual((await listBadgeSerials(history.id,0,'')).records.map(row=>[row.serial,row.uid]),[[1,users[1].uid],[3,users[0].uid]])
assert.equal((await backfillBadgeSerialPage(history.id,users[0].id,result.revision)).assigned,0)
assert.deepEqual(await p.userBadge.findMany({where:{badgeId:history.id},orderBy:{obtainedAt:'asc'}}),original)
assert.equal(await p.adminActionLog.count({where:{adminId:users[0].id,action:'BADGE_SERIAL_BACKFILL'}}),1)
const manual = await createBadge('manual')
await grant(users[0].id,manual.id,'legacy-manual-first')
await grant(users[1].id,manual.id,'legacy-manual-second')
await saveBadgeEdition(manual.id,users[0].id,{...cfg,total:3,method:'MANUAL',reserved:[2]})
assert.deepEqual(await assignHistoricalBadgeSerial(manual.id,users[0].id,users[1].uid,2),{serial:2,alreadyAssigned:false})
assert.deepEqual(await assignHistoricalBadgeSerial(manual.id,users[0].id,users[1].uid,2),{serial:2,alreadyAssigned:true})
await assert.rejects(assignHistoricalBadgeSerial(manual.id,users[0].id,users[0].uid,2))
assert.deepEqual((await listBadgeSerials(manual.id,0,'002')).records.map(row=>row.uid),[users[1].uid])
assert.equal(await p.adminActionLog.count({where:{adminId:users[0].id,action:'BADGE_SERIAL_ASSIGN_HISTORICAL'}}),1)
console.log('PASS historical order and idempotency, preserved grant rows, reserved manual assignment and inventory search')
await p.profile.create({data:{userId:owned.userId,displayName:tag+' profile'}})
const { getBadgeCollection, getBadgeAcquisitionPage } = await import('../../lib/badge-service')
assert.equal((await getBadgeCollection(owned.userId,owned.userId))?.items.find(row=>row.id===limited.id)?.serialEdition?.text,'002 / 3')
assert.equal((await getBadgeCollection(owned.userId,other.id))?.items.find(row=>row.id===limited.id)?.serialEdition?.text,'002 / 3')
assert.equal((await getBadgeAcquisitionPage(owned.userId,other.id,null)).items.find(row=>row.badge.id===limited.id)?.badge.serialEdition?.text,'002 / 3')
const { generateBadgeShareCard } = await import('../../lib/badge-share-card')
const { default: sharp } = await import('sharp')
const serialPng = await generateBadgeShareCard(owned.userId,limited.id)
assert.ok(serialPng)
await p.badgeSerialEdition.update({where:{badgeId:limited.id},data:{enabled:false}})
const comparisonPng = await generateBadgeShareCard(owned.userId,limited.id)
assert.ok(comparisonPng)
const footerCrop = {left:220,top:515,width:460,height:42}
assert.notDeepEqual(await sharp(serialPng).extract(footerCrop).raw().toBuffer(),await sharp(comparisonPng).extract(footerCrop).raw().toBuffer())
await p.badgeSerialEdition.update({where:{badgeId:limited.id},data:{enabled:true}})
await p.userBadge.update({where:{id:slot.currentUserBadgeId!},data:{isHidden:true}})
assert.equal((await getBadgeCollection(owned.userId,other.id))?.items.find(row=>row.id===limited.id),undefined)
assert.equal((await getBadgeAcquisitionPage(owned.userId,other.id,null)).items.find(row=>row.badge.id===limited.id),undefined)
console.log('PASS owner and public badge detail serial, hidden ownership privacy and actual PNG footer pixels')
} finally{await p.$disconnect()}
})().catch(e=>{console.error(e);process.exitCode=1});
