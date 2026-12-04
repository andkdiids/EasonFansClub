import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync,mkdirSync } from 'node:fs'
import dotenv from 'dotenv'
import sharp from 'sharp'
const url=process.env.FRAME_MARKET_DATABASE_URL
if(!url||!['127.0.0.1','localhost'].includes(new URL(url).hostname)||!/(qa|test)/i.test(new URL(url).pathname))throw Error('ISOLATED_FRAME_COS_DATABASE_REQUIRED')
process.env.DATABASE_URL=url
dotenv.config({path:['.env.local','.env'],quiet:true})
test('real private COS orphan cleanup survives absent objects and protects referenced historical material',async()=>{
 const {prisma}=await import('../lib/prisma'),{storePrivateFrameAsset}=await import('../lib/studio/frame-assets'),{cleanupFrameAssets}=await import('../lib/studio/frame-maintenance'),{getCosObject,deleteFromCos}=await import('../lib/tencent-cos'),{saveFrameDraft}=await import('../lib/studio/frame-projects'),{emptyFrameDocument}=await import('../lib/studio/frame-document')
 const owner=await prisma.user.findUniqueOrThrow({where:{id:'qa-local-editor-only'}})
 const bytes=await sharp({create:{width:256,height:256,channels:4,background:{r:3,g:50,b:200,alpha:.3}}}).png().toBuffer()
 const upload=()=>storePrivateFrameAsset(owner.id,new File([new Uint8Array(bytes)],'qa-cleanup.png',{type:'image/png'}),'ORIGINAL')
 const orphan=await upload(),protectedAsset=await upload(),alreadyAbsent=await upload(),old=new Date(Date.now()-8*86400000)
 await prisma.frameMarketAsset.updateMany({where:{id:{in:[orphan.id,protectedAsset.id,alreadyAbsent.id]}},data:{createdAt:old}})
 const doc={...emptyFrameDocument(),layers:[{id:'body',assetId:protectedAsset.id,kind:'BODY',name:'protected',x:512,y:512,scale:1,rotation:0,opacity:1,visible:true,locked:false}]}
 const project=await saveFrameDraft(owner.id,{requestKey:crypto.randomUUID(),title:'真实COS引用保护',document:doc})
 const tombstone=await prisma.frameMarketAsset.update({where:{id:alreadyAbsent.id},data:{purpose:'DELETING'}})
 await deleteFromCos(tombstone.storageKey)
 const ids=[orphan.id,protectedAsset.id,alreadyAbsent.id],before=await prisma.frameMarketAsset.findMany({where:{id:{in:ids}}})
 const dry=await cleanupFrameAssets();assert.equal(dry.find(row=>row.assetId===orphan.id)?.status,'DRY_RUN');assert.equal(await prisma.frameMarketAsset.count({where:{id:{in:ids}}}),3)
 const applied=await cleanupFrameAssets({apply:true})
 assert.equal(applied.find(row=>row.assetId===orphan.id)?.status,'DELETED');assert.equal(applied.find(row=>row.assetId===alreadyAbsent.id)?.status,'DELETED')
 assert.equal(await prisma.frameMarketAsset.count({where:{id:{in:[orphan.id,alreadyAbsent.id]}}}),0)
 const retained=await prisma.frameMarketAsset.findUniqueOrThrow({where:{id:protectedAsset.id}});assert.deepEqual(await getCosObject(retained.storageKey),bytes)
 assert.equal(await prisma.frameAssetReference.count({where:{projectId:project.id,assetId:protectedAsset.id}}),1)
 const again=await cleanupFrameAssets({apply:true});assert.ok(!again.some(row=>row.assetId===orphan.id||row.assetId===alreadyAbsent.id))
 mkdirSync('artifacts/beethoven-market',{recursive:true});appendFileSync('artifacts/beethoven-market/cos-maintenance.jsonl',JSON.stringify({case:'COS-CLEANUP-RECOVERY-REFERENCES',result:'PASS',before,after:await prisma.frameMarketAsset.findMany({where:{id:{in:ids}}}),applied:applied.filter(row=>ids.includes(row.assetId)),repeat:again.filter(row=>ids.includes(row.assetId))})+'\n')
 await prisma.$disconnect()
})
