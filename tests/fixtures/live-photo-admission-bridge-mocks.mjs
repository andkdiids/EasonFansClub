
export const controls={creates:0, recovers:0, scans:0, transcodes:0, pending:[], create:async()=>{}, recover:async()=>{}, transcode:async()=>{}}
export const NextResponse = { json:(body,options={})=>Response.json(body,options) }
export const enforceApiRateLimit=async()=>null
export const isAdminRole=()=>false
export const requireRequestUser=async req=>req.headers.has('authorization')?{user:{id:'fixture',role:'USER'}}:{response:Response.json({}, {status:401})}
export const getLivePhotoConfig=async()=>({enabled:true,maxUploadBytes:1024,transcodeConcurrency:1})
export const publicLivePhotoConfig=x=>x
export const listLivePhotoAssets=async()=>[]
export class LivePhotoServiceError extends Error {}
export const createLivePhotoAsset=async(args)=>{controls.creates++; if(!Buffer.isBuffer(args.cover)) throw Error('not multipart bytes');await controls.create();return {id:'fixture'}}
export const prisma={livePhotoAsset:{
  updateMany:async()=>{controls.recovers++;await controls.recover();return {count:0}},
  findMany:async()=>{controls.scans++;return controls.pending},
  findUnique:async()=>{controls.transcodes++;await controls.transcode();return null},
}}
export const getFfmpegExecutable=()=>{ throw new Error('Not expected in admission proof') }
export const buildTranscodeArgs=()=>{ throw new Error('Not expected in admission proof') }
export const readPrivateLivePhotoObject=()=>{ throw new Error('Not expected in admission proof') }
export const uploadPrivateLivePhotoObject=()=>{ throw new Error('Not expected in admission proof') }
export default function sharp() { throw new Error('Not expected in admission proof') }
export const deleteLivePhotoObjects=()=>{ throw new Error('Not expected in admission proof') }
