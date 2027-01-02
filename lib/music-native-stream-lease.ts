import {createHash,createHmac} from 'node:crypto'
import {SignJWT,jwtVerify} from 'jose'

/** A playback capability is not a login or refresh token. It authorizes only
 * one published, immutable revision for an existing mobile session and device.
 * The receiving route MUST independently check session, entitlement, beta gate,
 * installation and current revision on every request, including Range/HEAD. */
export const MUSIC_LEASE_AUDIENCE='ecfc-native-music-stream-v1'
export const MUSIC_LEASE_TYPE='native_music_stream_v1'
export const MUSIC_LEASE_MAX_SECONDS=8*60*60
const ISSUER='ecfc'
const ID=/^[A-Za-z0-9_-]{1,100}$/
const HEX=/^[a-f0-9]{64}$/
export type MusicLeaseClaims={userId:string;sessionId:string;songId:string;revisionKey:string;installationHash:string;expiresAt:number}
export function musicRevisionKey(path:string|null|undefined,revision:string|null|undefined):string|null{
 if(!path?.trim()||!revision?.trim())return null
 return createHash('sha256').update('ecfc-music-revision-v1\0').update(JSON.stringify([path,revision])).digest('hex')
}
function key(secret:string){if(secret.trim().length<32)throw new Error('MUSIC_LEASE_SECRET_UNAVAILABLE');return createHmac('sha256',secret.trim()).update('ecfc/native-music-stream/v1').digest()}
function valid(input:Omit<MusicLeaseClaims,'expiresAt'>){return ID.test(input.userId)&&ID.test(input.sessionId)&&ID.test(input.songId)&&HEX.test(input.revisionKey)&&HEX.test(input.installationHash)}
export async function signMusicLease(secret:string,claims:Omit<MusicLeaseClaims,'expiresAt'>,sessionExpiresAt:Date,now=new Date(),maxSeconds=MUSIC_LEASE_MAX_SECONDS){
 if(!valid(claims)||!Number.isInteger(maxSeconds)||maxSeconds<1||maxSeconds>MUSIC_LEASE_MAX_SECONDS)throw new Error('INVALID_MUSIC_LEASE')
 const iat=Math.floor(now.getTime()/1000),exp=Math.min(iat+maxSeconds,Math.floor(sessionExpiresAt.getTime()/1000));if(!Number.isSafeInteger(exp)||exp<=iat)throw new Error('SESSION_EXPIRED')
 const token=await new SignJWT({typ:MUSIC_LEASE_TYPE,sid:claims.sessionId,song:claims.songId,rev:claims.revisionKey,installation:claims.installationHash}).setProtectedHeader({alg:'HS256',typ:'JWT'}).setIssuer(ISSUER).setAudience(MUSIC_LEASE_AUDIENCE).setSubject(claims.userId).setIssuedAt(iat).setExpirationTime(exp).sign(key(secret))
 return {token,expiresAt:new Date(exp*1000).toISOString()}
}
export async function verifyMusicLease(secret:string,token:string,expected:{songId:string;installationHash:string},now=new Date()):Promise<MusicLeaseClaims|null>{
 if(!token||token.length>2048)return null
 const signingKey=key(secret)
 try{const {payload}=await jwtVerify(token,signingKey,{algorithms:['HS256'],issuer:ISSUER,audience:MUSIC_LEASE_AUDIENCE,currentDate:now,requiredClaims:['iat','exp','sub']})
  if(payload.typ!==MUSIC_LEASE_TYPE||typeof payload.sub!=='string'||typeof payload.sid!=='string'||typeof payload.song!=='string'||typeof payload.rev!=='string'||typeof payload.installation!=='string'||typeof payload.iat!=='number'||typeof payload.exp!=='number'||payload.exp<=payload.iat||payload.exp-payload.iat>MUSIC_LEASE_MAX_SECONDS||payload.iat>Math.floor(now.getTime()/1000)||payload.song!==expected.songId||payload.installation!==expected.installationHash)return null
  const claims={userId:payload.sub,sessionId:payload.sid,songId:payload.song,revisionKey:payload.rev,installationHash:payload.installation,expiresAt:payload.exp}
  return valid(claims)?claims:null
 }catch{return null}
}
/** Explicitly fail closed if any live physical authorization condition changes. */
export function leaseMatchesLiveState(claims:MusicLeaseClaims,session:{id:string;userId:string;revokedAt:Date|null;expiresAt:Date;active:boolean;canPlayFull:boolean}|null,song:{id:string;published:boolean;sourceAudioPath:string|null;sourceAudioRevision:string|null}|null,now=new Date()){
 return Boolean(session&&song&&session.id===claims.sessionId&&session.userId===claims.userId&&session.revokedAt===null&&session.expiresAt>now&&session.active&&session.canPlayFull&&song.id===claims.songId&&song.published&&musicRevisionKey(song.sourceAudioPath,song.sourceAudioRevision)===claims.revisionKey&&claims.expiresAt>Math.floor(now.getTime()/1000))
}
