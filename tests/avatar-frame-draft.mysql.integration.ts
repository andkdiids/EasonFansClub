import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { appendFileSync,mkdirSync } from 'node:fs'
import { PrismaClient } from '@prisma/client'
import { emptyFrameDocument } from '../lib/studio/frame-document'
const url=process.env.FRAME_MARKET_DATABASE_URL
if(!url||!['127.0.0.1','localhost','mysql'].includes(new URL(url).hostname)||!/(qa|test)/i.test(new URL(url).pathname))throw Error('ISOLATED_FRAME_DATABASE_REQUIRED')
process.env.DATABASE_URL=url
const db=new PrismaClient({datasourceUrl:url})
test('cloud frame drafts and immutable submissions use real ownership, version and reference constraints',async t=>{
 const {saveFrameDraft,submitFrameProject}=await import('../lib/studio/frame-projects')
 const suffix=randomUUID(),users=await Promise.all(['owner','other'].map(name=>db.user.create({data:{username:`qa-draft-${name}-${suffix}`,usernameNormalized:`qa-draft-${name}-${suffix}`,nickname:name,passwordHash:'isolated-fixture'}})))
 const [owner,other]=users,asset=await db.frameMarketAsset.create({data:{ownerId:owner.id,purpose:'ORIGINAL',storageKey:`qa-draft/${suffix}/original.png`,sha256:'a'.repeat(64),width:512,height:512,bytes:1024}}),final=await db.frameMarketAsset.create({data:{ownerId:owner.id,purpose:'FINAL',storageKey:`qa-draft/${suffix}/final.png`,sha256:'b'.repeat(64),width:1024,height:1024,bytes:2048}})
 const document={...emptyFrameDocument(),layers:[{id:'body',assetId:asset.id,kind:'BODY',name:'body',x:512,y:512,scale:1,rotation:0,opacity:1,visible:true,locked:false}]}
 let project:{id:string;version:number},submittedId=''
 const evidence='artifacts/beethoven-market/draft-matrix.jsonl';mkdirSync('artifacts/beethoven-market',{recursive:true})
 const snapshot=async()=>({projects:await db.studioProject.findMany({where:{userId:owner.id}}),references:await db.frameAssetReference.findMany({where:{Asset:{ownerId:owner.id}}}),submissions:await db.frameSubmission.findMany({where:{creatorId:owner.id}}),ledgerCount:await db.pointLog.count({where:{userId:owner.id}})})
 const scenario=(name:string,action:()=>Promise<void>)=>t.test(name,async()=>{const before=await snapshot();try{await action();appendFileSync(evidence,JSON.stringify({runId:suffix,name,before,after:await snapshot(),result:'PASS'})+'\n')}catch(error){appendFileSync(evidence,JSON.stringify({runId:suffix,name,before,after:await snapshot(),result:'FAIL'})+'\n');throw error}})
 try{
  await scenario('same create key on independent concurrent requests creates one private cloud project',async()=>{const key=randomUUID(),input={requestKey:key,title:'frame',document};const [a,b]=await Promise.all([saveFrameDraft(owner.id,input,db),saveFrameDraft(owner.id,input,db)]);assert.equal(a.id,b.id);assert.equal(a.version,b.version);project=a;assert.equal(await db.frameAssetReference.count({where:{projectId:a.id,submissionId:null}}),1);assert.equal(a.visibility,'PRIVATE')})
  await scenario('lost update response reuses exact snapshot but competing edits cannot overwrite it',async()=>{const input={projectId:project.id,expectedVersion:project.version,title:'changed',document};const [a,b]=await Promise.all([saveFrameDraft(owner.id,input,db),saveFrameDraft(owner.id,input,db)]);assert.equal(a.version,project.version+1);assert.equal(b.version,a.version);await assert.rejects(saveFrameDraft(owner.id,{...input,title:'different-device'},db),/DRAFT_VERSION_CHANGED/);project=a})
  await scenario('foreign asset, wrong project owner and cleanup tombstone cannot enter a cloud draft',async()=>{await assert.rejects(saveFrameDraft(other.id,{requestKey:randomUUID(),title:'stolen',document},db),/ASSET_OWNERSHIP_INVALID/);await assert.rejects(saveFrameDraft(other.id,{projectId:project.id,expectedVersion:project.version,title:'stolen',document:emptyFrameDocument()},db),/PROJECT_NOT_FOUND/);const tombstone=await db.frameMarketAsset.create({data:{ownerId:owner.id,purpose:'DELETING',storageKey:`qa-draft/${suffix}/deleted.png`,sha256:'c'.repeat(64),width:512,height:512,bytes:1024}});await assert.rejects(saveFrameDraft(owner.id,{requestKey:randomUUID(),title:'deleted',document:{...document,layers:document.layers.map(l=>({...l,assetId:tombstone.id}))}},db),/ASSET_OWNERSHIP_INVALID/)})
  await scenario('concurrent submission and response-loss retry preserve one immutable version and no rewards',async()=>{const input={projectId:project.id,expectedVersion:project.version,finalAssetId:final.id,copyrightDeclaration:'owned by isolated author',aiDeclaration:' 是 '};
   for(const aiDeclaration of [undefined,null,true,1,{},['是'],'',' ','yes','否。','是否']){
    await assert.rejects(submitFrameProject(owner.id,{...input,aiDeclaration},db),{code:'AI_DECLARATION_REQUIRED'})
   }
   const [a,b]=await Promise.all([submitFrameProject(owner.id,input,db),submitFrameProject(owner.id,input,db)]);assert.equal(a.id,b.id)
   assert.equal(a.aiDeclaration,'是')
   assert.ok(a.aiDeclaredAt instanceof Date)
   assert.equal(a.status,'PENDING')
   const retry=await submitFrameProject(owner.id,{...input,aiDeclaration:'是'},db)
   assert.equal(retry.id,a.id)
   assert.deepEqual(retry.aiDeclaredAt,a.aiDeclaredAt)
   await assert.rejects(submitFrameProject(owner.id,{...input,aiDeclaration:'否'},db),{code:'SUBMISSION_IDEMPOTENCY_CONFLICT'})
   submittedId=a.id;assert.equal(await db.frameSubmission.count({where:{projectId:project.id,version:project.version}}),1);assert.equal(await db.pointLog.count({where:{userId:owner.id}}),0);await assert.rejects(db.frameMarketAsset.delete({where:{id:final.id}}),e=>typeof e==='object'&&e!==null&&'code'in e&&e.code==='P2003')})
  await scenario('new draft edits leave submitted document and all referenced historical assets unchanged',async()=>{const old=await db.frameSubmission.findUniqueOrThrow({where:{id:submittedId}});const updated=await saveFrameDraft(owner.id,{projectId:project.id,expectedVersion:project.version,title:'new-version',document:{...document,layers:[]}},db);assert.equal(updated.version,project.version+1);assert.equal(updated.reviewStatus,'NONE');assert.deepEqual((await db.frameSubmission.findUniqueOrThrow({where:{id:submittedId}})).document,old.document);assert.equal(await db.frameAssetReference.count({where:{assetId:asset.id,submissionId:submittedId}}),1);assert.equal(await db.frameAssetReference.count({where:{projectId:project.id,submissionId:null}}),0)})
 }finally{await db.$disconnect()}
})
