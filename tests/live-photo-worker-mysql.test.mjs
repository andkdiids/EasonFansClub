
import fs from 'node:fs'
import path from 'node:path'
import cp from 'node:child_process'
import os from 'node:os'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'

const root = process.cwd()
// Anchor the fixture's loader in this checkout, including when run from an
// isolated temporary copy. Only the explicit module map below can load app code.
const checkoutUrl = pathToFileURL(path.join(root, 'package.json'))
const loadFixtureDependency = createRequire(checkoutUrl)
const ts = loadFixtureDependency('typescript')
const sharp = loadFixtureDependency('sharp')
function load(file,stubs){
 const src=fs.readFileSync(path.join(root,file),'utf8');
 const js=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;
 const m={exports:{}};new Function('module','exports','require',js)(m,m.exports,id=>{if(Object.hasOwn(stubs,id))return stubs[id];if(id.startsWith('node:')||['sharp','@ffmpeg-installer/ffmpeg'].includes(id))return loadFixtureDependency(id);throw Error('Unapproved dependency '+id)});return m.exports;
}
process.env.FFMPEG_PATH = loadFixtureDependency('@ffmpeg-installer/ffmpeg').path;
const ff=load('lib/live-photo-ffmpeg.ts',{});
const gate=load('lib/live-photo-admission.ts',{});
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ecfc-348-worker-'));
const objects=new Map();
let hold=null, beforeCAS;
function latch(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
const url=process.env.LIVE_PHOTO_MYSQL_TEST_URL;
const exact='mysql://root:live-photo-worker-qa-only@127.0.0.1:3306/ecfc_live_photo_worker_qa';
if(url && (url!==exact || process.env.DATABASE_URL!==exact)) {
  throw Error('Live Photo SQL test requires its dedicated loopback URL and matching app configuration');
}
const persisted=url ? load('lib/prisma.ts', {'@prisma/client':loadFixtureDependency('@prisma/client')}).prisma : null;
const db={livePhotoAsset:{
  findUnique:input=>persisted.livePhotoAsset.findUnique(input),
  findMany:input=>persisted.livePhotoAsset.findMany(input),
  updateMany:async input=>{if(beforeCAS)await beforeCAS(input);return persisted.livePhotoAsset.updateMany(input)},
}};
const storage={
 readPrivateLivePhotoObject:async({key,range})=>{const row=objects.get(key);if(!row)throw Error('missing synthetic key');return {body:range?row.body.subarray(range.start,range.end+1):row.body}},
 uploadPrivateLivePhotoObject:async({key,body,contentType})=>{if(hold && key.startsWith(hold.prefix)){hold.started.resolve();await hold.release.promise} objects.set(key,{body,contentType});return key},
 deleteLivePhotoObjects:async keys=>keys.forEach(key=>objects.delete(key))
};
const config={maxVideoEdge:120,maxFps:15,maxDurationSeconds:1,quality:24,keepAudio:false,maxAssetBytes:1e6,transcodeTimeoutMs:10000,transcodeConcurrency:1};
const common={'@/lib/prisma':{prisma:db},'@/lib/live-photo-storage':storage};
const newWorker=()=>load('lib/live-photo-transcode.ts',{...common,'@/lib/live-photo-config-store':{getLivePhotoConfig:async()=>config},'@/lib/live-photo-ffmpeg':ff,'@/lib/live-photo-admission':gate});
const worker=newWorker();
class ServiceError extends Error {constructor(code,message,status){super(message);this.code=code;this.status=status}}
const cancel=load('app/api/media/live-photo/[assetId]/cancel/route.ts',{...common,'next/server':{NextResponse:Response},'@/lib/security':{requireRequestUser:async req=>{const id=req.headers.get('x-fixture-owner');return id?{user:{id,role:'USER'}}:{response:Response.json({}, {status:401})}},isAdminRole:()=>false},'@/lib/live-photo-service':{LivePhotoServiceError:ServiceError,getOwnedAsset:async(id,owner)=>{const row=await persisted.livePhotoAsset.findUnique({where:{id}});if(!row||row.ownerId!==owner)throw new ServiceError('FORBIDDEN','denied',403);return {...row}},deleteLivePhotoAsset:async()=>{throw Error('not used: only in-flight cancellation')}}});
async function until(fn){const end=Date.now()+16000;while(!await fn()){if(Date.now()>end)throw Error('fixture timeout');await new Promise(r=>setTimeout(r,20))}}
test('Live Photo cancel and stale attempt fencing use real isolated MySQL', { skip:!url, timeout:55000 }, async()=>{
 const suffix=randomUUID().replaceAll('-','').slice(0,12);
 const owner='qa-live-owner-'+suffix, other='qa-live-other-'+suffix;
 const ids=[];
 const row=id=>persisted.livePhotoAsset.findUniqueOrThrow({where:{id}});
 const request=(id,user)=>cancel.POST(new Request('http://localhost/api/synthetic',{method:'POST',headers:user?{'x-fixture-owner':user}:{}}),{params:Promise.resolve({assetId:id})});
 const prefix=id=>'isolated/'+id+'/';
 const stored=id=>[...objects.keys()].filter(key=>key.startsWith(prefix(id)));
 const releaseAll=[];
 function pause(id){
   hold={prefix:prefix(id),started:latch(),release:latch()};
   releaseAll.push(hold.release.resolve);
   return hold;
 }
 const workers=[worker];
 try {
   for(const id of [owner,other]) await persisted.user.create({data:{id,username:id,usernameNormalized:id,passwordHash:'synthetic-only',nickname:id}});
   const file=path.join(tmp,'synthetic.mov');
   cp.execFileSync(ff.getFfmpegExecutable(),['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=96x160:rate=20','-t','1','-c:v','libx264',file],{timeout:12000});
   const clip=fs.readFileSync(file), jpeg=await sharp({create:{width:96,height:160,channels:3,background:'#4080aa'}}).jpeg().toBuffer();
   async function put(kind,video=clip){
     const id='qa-live-'+kind+'-'+suffix, sourceCoverKey=prefix(id)+'source-cover',sourceVideoKey=prefix(id)+'source.mov';
     await persisted.livePhotoAsset.create({data:{id,ownerId:owner,requestKey:id,status:'PENDING',sourceCoverKey,sourceVideoKey}});
     ids.push(id);objects.set(sourceCoverKey,{body:jpeg});objects.set(sourceVideoKey,{body:video});
     return id;
   }
   const bad=await put('bad',Buffer.from('not a usable video'));
   worker.enqueueLivePhotoTranscode(bad);
   await until(async()=>(await row(bad)).status==='FAILED');
   assert.match((await row(bad)).errorCode,/^LIVE_PHOTO_/);

   const cancelled=await put('cancel');
   const cancelWrites=pause(cancelled);
   worker.enqueueLivePhotoTranscode(cancelled);
   await cancelWrites.started.promise;
   assert.equal((await request(cancelled,null)).status,401);
   assert.equal((await request(cancelled,other)).status,403);
   assert.equal((await request(cancelled,owner)).status,200);
   assert.equal((await row(cancelled)).status,'CANCELLED');
   cancelWrites.release.resolve();
   await until(()=>!worker.activeLivePhotoAssetIds().has(cancelled));
   assert.equal((await row(cancelled)).status,'CANCELLED');
   assert.deepEqual(stored(cancelled),[]);

   const ready=await put('ready'), readyWrites=pause(ready);
   worker.enqueueLivePhotoTranscode(ready);
   await readyWrites.started.promise;
   beforeCAS=async({where,data})=>{
     if(where.id!==ready||data.stage!=='cancelled')return;
     readyWrites.release.resolve();
     await until(async()=>(await row(ready)).status==='READY');
   };
   const response=await request(ready,owner);
   beforeCAS=undefined;
   assert.equal(response.status,409);
   assert.equal((await response.json()).code,'ALREADY_READY');
   const winner=await row(ready);
   assert.equal(winner.status,'READY');
   assert.equal((await sharp(objects.get(winner.coverKey).body).metadata()).format,'webp');
   assert.deepEqual(await ff.probeVideoWithFfmpeg(objects.get(winner.videoKey).body),{width:72,height:120,durationMs:1000,hasAudio:false});

   const recovered=await put('recover'), oldWrites=pause(recovered);
   worker.enqueueLivePhotoTranscode(recovered);
   await oldWrites.started.promise;
   await persisted.livePhotoAsset.update({where:{id:recovered},data:{updatedAt:new Date(Date.now()-6*60000)}});
   hold=null;
   const retry=newWorker();workers.push(retry);
   assert.equal(await retry.recoverUnfinishedLivePhotos(),1);
   await until(async()=>(await row(recovered)).status==='READY');
   const newVideo=(await row(recovered)).videoKey;
   oldWrites.release.resolve();
   await until(()=>!worker.activeLivePhotoAssetIds().has(recovered));
   assert.equal((await row(recovered)).videoKey,newVideo);
   assert.ok(objects.has(newVideo));
   assert.equal(stored(recovered).filter(key=>key.startsWith(prefix(recovered)+'processed-')).length,3);
 } finally {
   beforeCAS=undefined;
   for(const release of releaseAll)release();
   try {
     await until(()=>workers.every(w=>w.activeLivePhotoAssetIds().size===0));
     await persisted.livePhotoAsset.deleteMany({where:{id:{in:ids},ownerId:owner}});
     await persisted.user.deleteMany({where:{id:{in:[owner,other]}}});
   } finally {
     await persisted.$disconnect();
     fs.rmSync(tmp,{recursive:true,force:true});
   }
 }
});
