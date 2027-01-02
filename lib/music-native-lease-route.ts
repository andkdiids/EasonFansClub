import {NextResponse} from 'next/server'
import {getBearerToken,resolveMobileAccess} from '@/lib/mobile-auth'
import {BETA_INSTALLATION_HEADER,hashInstallationId,isMobileBetaClient,normalizeInstallationId,resolveMobileBetaAccess} from '@/lib/mobile-beta'
import {canPlayFullMusic} from '@/lib/music-playback'
import {prisma} from '@/lib/prisma'
import {consumeRateLimitFailClosed,rateLimitResponse} from '@/lib/security'
import {toPublicMediaUrl} from '@/lib/media-url'
import {streamProtectedGuessSongAudio} from '@/lib/protected-audio'
import {leaseMatchesLiveState,verifyMusicLease} from './music-native-stream-lease'
import {planNativeQueue,readQueueRequestBody} from './music-native-queue-policy'
export const MUSIC_LEASE_HEADER='x-ecfc-music-lease'
const secret=()=>process.env.MOBILE_ACCESS_TOKEN_SECRET||''
const privateHeaders={'Cache-Control':'private, no-store, max-age=0',Vary:'Authorization, x-ecfc-beta-installation-id', 'Referrer-Policy':'no-referrer'}
function failure(code:string,status:number){return NextResponse.json({ok:false,code,message:code},{status,headers:privateHeaders})}
type DeviceResult={ok:true;installationHash:string}|{ok:false;response:Response}
async function device(request:Request):Promise<DeviceResult>{
 const installation=normalizeInstallationId(request.headers.get(BETA_INSTALLATION_HEADER));if(!isMobileBetaClient(request)||!installation)return {ok:false,response:failure('NATIVE_DEVICE_REQUIRED',403)}
 const beta=await resolveMobileBetaAccess(request);if(beta)return {ok:false,response:beta}
 return {ok:true,installationHash:hashInstallationId(installation)}
}
async function liveSession(id:string,userId:string,now:Date){
 return prisma.mobileAuthSession.findFirst({where:{id,userId,revokedAt:null,expiresAt:{gt:now},User:{isDeleted:false,status:'ACTIVE'}},select:{id:true,userId:true,revokedAt:true,expiresAt:true,User:{select:{role:true,canPlayFullMusic:true,status:true,isDeleted:true}}}})
}
/** Native-only endpoint. Never uses cookie fallback and never emits private storage paths. */
export async function createNativeMusicQueue(request:Request){
 try{
  const d=await device(request);if(!d.ok)return d.response
  if(!getBearerToken(request.headers.get('authorization')))return failure('UNAUTHENTICATED',401)
  const mobile=await resolveMobileAccess(request);if(!mobile)return failure('UNAUTHENTICATED',401)
  const items=await readQueueRequestBody(request);if(!items)return failure('INVALID_QUEUE',400)
  const limit=await consumeRateLimitFailClosed(`session:${mobile.claims.sessionId}`,'easmusic-native-queue',20,60).catch(()=>null);if(!limit)return failure('MUSIC_QUEUE_UNAVAILABLE',503);if(limit.limited)return rateLimitResponse(limit)
  const now=new Date(),session=await liveSession(mobile.claims.sessionId,mobile.claims.userId,now);if(!session)return failure('UNAUTHENTICATED',401)
  const rows=await prisma.musicSong.findMany({where:{id:{in:items.map(i=>i.id)},MusicAlbum:{status:'PUBLISHED'}},select:{id:true,previewUrl:true,previewDuration:true,sourceAudioPath:true,sourceAudioRevision:true}})
  const authorized=await planNativeQueue({items,rows,canPlayFull:canPlayFullMusic(session.User),userId:session.userId,sessionId:session.id,installationHash:d.installationHash,sessionExpiresAt:session.expiresAt,secret:secret(),now,publicUrl:toPublicMediaUrl})
  return NextResponse.json({ok:true,version:1,items:authorized},{headers:privateHeaders})
 }catch{ return failure('MUSIC_QUEUE_UNAVAILABLE',503) }
}
/** Only the existing exact protected audio route calls this branch, never generic auth.
 * HEAD/Range are checked identically. Revocation and revision checks use primary DB. */
export async function resolveNativeMusicLeaseAudio(request:Request,songId:string,stream:typeof streamProtectedGuessSongAudio=streamProtectedGuessSongAudio){
 if(!['GET','HEAD'].includes(request.method)||request.headers.get(MUSIC_LEASE_HEADER)!=='1')return failure('MUSIC_LEASE_INVALID',401)
 try{
  const d=await device(request);if(!d.ok)return d.response
  const token=getBearerToken(request.headers.get('authorization'));if(!token)return failure('MUSIC_LEASE_INVALID',401)
  const now=new Date(),claims=await verifyMusicLease(secret(),token,{songId,installationHash:d.installationHash},now);if(!claims)return failure('MUSIC_LEASE_INVALID',401)
  const session=await liveSession(claims.sessionId,claims.userId,now);if(!session||!canPlayFullMusic(session.User))return failure('MUSIC_LEASE_REVOKED',403)
  const song=await prisma.musicSong.findFirst({where:{id:songId,MusicAlbum:{status:'PUBLISHED'}},select:{id:true,sourceAudioPath:true,sourceAudioRevision:true}})
  const live={...session,active:session.User.status==='ACTIVE'&&!session.User.isDeleted,canPlayFull:canPlayFullMusic(session.User)}
  if(!song?.sourceAudioPath||!leaseMatchesLiveState(claims,live,{...song,published:true},new Date()))return failure('MUSIC_VERSION_UNAVAILABLE',404)
  return stream(request,song.sourceAudioPath)
 }catch{return failure('MUSIC_STREAM_UNAVAILABLE',503)}
}
