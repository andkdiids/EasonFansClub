
export const ctl={ cleanupCalls:0, upload:async()=>{} }
export const objects=new Map(), rows=new Map()
export const NextResponse={json:(body,options={})=>Response.json(body,options)}
export const enforceApiRateLimit=async()=>null
export const isAdminRole=()=>false
export const requireRequestUser=async req=>{const id=req.headers.get('x-fixture-owner');return id?{user:{id,role:'USER'}}:{response:Response.json({}, {status:401})}}
export const getLivePhotoConfig=async()=>({enabled:true,maxUploadBytes:1024,transcodeConcurrency:1,maxVideoEdge:120,maxFps:15,maxDurationSeconds:1,quality:25,keepAudio:false,maxAssetBytes:1024,transcodeTimeoutMs:5000})
export const publicLivePhotoConfig=x=>x
export const isLivePhotoMarker=()=>false
export const livePhotoIdFromMarker=()=>null
export const mayViewLivePhoto=()=>false
export const toPublicMediaUrl=x=>x
export const probeLivePhotoUpload=()=>({ok:true, durationMs:500, width:96, height:160, hasAudio:false, pairing:'MANUAL'})
export const probeVideoWithFfmpeg=async()=>null
export const prisma={livePhotoAsset:{
  findUnique:async({where})=>{const row=rows.get(where.id);return row?{...row}:null},
  update:async({where,data})=>{const row=rows.get(where.id);Object.assign(row,data);return {...row}},
  updateMany:async({where,data})=>{const row=rows.get(where.id);if(!row||row.status!==where.status||row.updatedAt.getTime()!==where.updatedAt.getTime())return {count:0};Object.assign(row,data);return {count:1}},
  create:async()=>{throw new Error('write failure must leave no database row')},
}}
export const getFfmpegExecutable=()=>process.execPath
export const buildTranscodeArgs=({outputPath})=>['-e',"require('node:fs').writeFileSync(process.argv[1],'synthetic-decoded-output')",outputPath]
export const readPrivateLivePhotoObject=async({key})=>({body:objects.get(key)})
export const uploadPrivateLivePhotoObject=async({key,body})=>{await ctl.upload(key);objects.set(key,body);return key}
export const deleteLivePhotoObjects=async keys=>{ctl.cleanupCalls++;keys.forEach(key=>objects.delete(key))}
export default function sharp() {
  const fake={metadata:async()=>({width:96,height:160}),rotate:()=>fake,resize:()=>fake,webp:()=>fake,toBuffer:async()=>Buffer.from('fixture-output')}
  return fake
}
export const lockComposerOwner = async () => { throw new Error('unexpected draft lock in upload fixture') }
export const activeLifecycleDraftReferencesMedia = async () => { throw new Error('unexpected draft lookup in upload fixture') }
export const toLivePhotoMarker = id => '[[live-photo:' + id + ']]'
