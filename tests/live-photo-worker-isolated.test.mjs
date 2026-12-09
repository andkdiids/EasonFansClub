
import fs from 'node:fs'
import path from 'node:path'
import cp from 'node:child_process'
import os from 'node:os'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'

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
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ecfc-348-worker-'));
const objects=new Map(),rows=new Map(); let hold=null;
function latch(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
const db={livePhotoAsset:{findUnique:async({where})=>rows.has(where.id)?{...rows.get(where.id)}:null,update:async({where,data})=>{const row=rows.get(where.id);if(!row)throw Error('row not found');Object.assign(row,data);return {...row}}}};
db.livePhotoAsset.updateMany=async({where,data})=>{const row=rows.get(where.id);if(!row||Object.entries(where).some(([k,v])=>v instanceof Date?row[k]?.getTime()!==v.getTime():typeof v==='object'?!v.in.includes(row[k]):row[k]!==v))return {count:0};Object.assign(row,data);return {count:1}};
let beforeCAS;
const updateMany=db.livePhotoAsset.updateMany;
db.livePhotoAsset.updateMany=async(q)=>{if(beforeCAS)await beforeCAS(q);return updateMany(q)};
const storage={
 readPrivateLivePhotoObject:async({key,range})=>{const row=objects.get(key);if(!row)throw Error('missing synthetic key');return {body:range?row.body.subarray(range.start,range.end+1):row.body}},
 uploadPrivateLivePhotoObject:async({key,body,contentType})=>{if(hold && key.startsWith(hold.prefix)){hold.started.resolve();await hold.release.promise} objects.set(key,{body,contentType});return key},
 deleteLivePhotoObjects:async keys=>keys.forEach(key=>objects.delete(key))
};
const config={maxVideoEdge:120,maxFps:15,maxDurationSeconds:1,quality:24,keepAudio:false,maxAssetBytes:1e6,transcodeTimeoutMs:10000,transcodeConcurrency:1};
const common={'@/lib/prisma':{prisma:db},'@/lib/live-photo-storage':storage};
const newWorker=()=>load('lib/live-photo-transcode.ts',{...common,'@/lib/live-photo-config-store':{getLivePhotoConfig:async()=>config},'@/lib/live-photo-ffmpeg':ff});
const worker=newWorker();
class ServiceError extends Error {constructor(code,message,status){super(message);this.code=code;this.status=status}}
const cancel=load('app/api/media/live-photo/[assetId]/cancel/route.ts',{...common,'next/server':{NextResponse:Response},'@/lib/security':{requireRequestUser:async req=>{const id=req.headers.get('x-fixture-owner');return id?{user:{id,role:'USER'}}:{response:Response.json({}, {status:401})}},isAdminRole:()=>false},'@/lib/live-photo-service':{LivePhotoServiceError:ServiceError,getOwnedAsset:async(id,owner)=>{const row=rows.get(id);if(!row||row.ownerId!==owner)throw new ServiceError('FORBIDDEN','denied',403);return {...row}},deleteLivePhotoAsset:async()=>{throw Error('not used: only in-flight cancellation')}}});
async function until(fn){const end=Date.now()+16000;while(!fn()){if(Date.now()>end)throw Error('fixture timeout');await new Promise(r=>setTimeout(r,20))}}
test('real Live Photo worker processes and safely cancels private synthetic media', { timeout: 45000 }, async()=>{
 try {
 const file=path.join(tmp,'synthetic.mov');cp.execFileSync(ff.getFfmpegExecutable(),['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=96x160:rate=20','-t','1','-c:v','libx264',file],{timeout:12000});
 const clip=fs.readFileSync(file),jpeg=await sharp({create:{width:96,height:160,channels:3,background:'#4080aa'}}).jpeg().toBuffer();
 function put(id,video=clip){const prefix='isolated/'+id;const row={id,ownerId:'fixture-owner',status:'PENDING',sourceCoverKey:prefix+'/source-cover',sourceVideoKey:prefix+'/source.mov',hasAudio:false,updatedAt:new Date(1000)};rows.set(id,row);objects.set(row.sourceCoverKey,{body:jpeg});objects.set(row.sourceVideoKey,{body:video});return row}
 const good=put('synthetic-ready');worker.enqueueLivePhotoTranscode(good.id);await until(()=>good.status==='READY'||good.status==='FAILED');assert.equal(good.status,'READY');assert.equal((await sharp(objects.get(good.coverKey).body).metadata()).format,'webp');assert.deepEqual(await ff.probeVideoWithFfmpeg(objects.get(good.videoKey).body),{width:72,height:120,durationMs:1000,hasAudio:false});console.log('actual worker READY; output WebP+H264 decodes');
 const bad=put('synthetic-bad',Buffer.from('not a playable video'));worker.enqueueLivePhotoTranscode(bad.id);await until(()=>bad.status==='READY'||bad.status==='FAILED');assert.equal(bad.status,'FAILED');assert.match(bad.errorCode,/^LIVE_PHOTO_/);console.log('actual worker invalid clip FAILED with bounded code');
 const victim=put('synthetic-cancel');hold={prefix:'isolated/'+victim.id+'/',started:latch(),release:latch()};worker.enqueueLivePhotoTranscode(victim.id);await Promise.race([hold.started.promise,new Promise((_,rej)=>{const t=setTimeout(()=>rej(Error('hold not reached')),12000);t.unref()})]);assert.equal(victim.stage,'upload-results');
 const request=owner=>cancel.POST(new Request('http://localhost/api/synthetic',{method:'POST',headers:owner?{'x-fixture-owner':owner}:{}}),{params:Promise.resolve({assetId:victim.id})});
 try{assert.equal((await request(null)).status,401);assert.equal((await request('fixture-other')).status,403);assert.equal((await request('fixture-owner')).status,200);assert.equal(victim.status,'CANCELLED');assert.equal([...objects.keys()].filter(k=>k.startsWith(hold.prefix)).length,0)}finally{hold.release.resolve()}
 await until(()=>!worker.activeLivePhotoAssetIds().has(victim.id));const result={status:victim.status,reappeared:[...objects.keys()].filter(k=>k.startsWith(hold.prefix)).length};console.log(JSON.stringify(result));assert.deepEqual(result,{status:'CANCELLED',reappeared:0});
 const ready=await cancel.POST(new Request('http://localhost/api/synthetic',{method:'POST',headers:{'x-fixture-owner':'fixture-owner'}}),{params:Promise.resolve({assetId:good.id})});
 assert.equal(ready.status,409);
 assert.equal(good.status,'READY');
 assert.ok(objects.has(good.videoKey));

 // Worker wins between the cancel route's owned read and its status update.
 const winner=put('synthetic-winner');
 hold={prefix:'isolated/'+winner.id+'/',started:latch(),release:latch()};
 worker.enqueueLivePhotoTranscode(winner.id);
 await hold.started.promise;
 const wins=hold;
 beforeCAS=async ({where,data})=>{
   if(where.id!==winner.id||data.stage!=='cancelled')return;
   wins.release.resolve();
   await until(()=>winner.status==='READY');
 };
 try {
   const response=await cancel.POST(new Request('http://localhost/api/synthetic',{method:'POST',headers:{'x-fixture-owner':'fixture-owner'}}),{params:Promise.resolve({assetId:winner.id})});
   assert.equal(response.status,409);
   assert.equal((await response.json()).code,'ALREADY_READY');
   assert.equal(winner.status,'READY');
   assert.ok(objects.has(winner.videoKey));
 } finally { beforeCAS=undefined; wins.release.resolve(); hold=null; }

 // Recovered attempt publishes while the old one is still writing. Old
 // cleanup must delete only its private attempt outputs, not the winner.
 const recovered=put('synthetic-recovered');
 hold={prefix:'isolated/'+recovered.id+'/',started:latch(),release:latch()};
 const oldHold=hold;
 worker.enqueueLivePhotoTranscode(recovered.id);
 await oldHold.started.promise;
 Object.assign(recovered,{status:'PENDING',stage:'recovered',updatedAt:new Date(recovered.updatedAt.getTime()+1)});
 hold=null;
 const second=newWorker();
 second.enqueueLivePhotoTranscode(recovered.id);
 try { await until(()=>recovered.status==='READY'); }
 finally { oldHold.release.resolve(); }
 const winnerKey=recovered.videoKey;
 await until(()=>!worker.activeLivePhotoAssetIds().has(recovered.id));
 assert.equal(recovered.videoKey,winnerKey);
 assert.ok(objects.has(winnerKey));
 assert.equal([...objects.keys()].filter(k=>k.startsWith('isolated/'+recovered.id+'/processed-')).length,3);
 } finally { fs.rmSync(tmp,{recursive:true,force:true}) }
});
