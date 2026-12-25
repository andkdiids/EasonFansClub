import { createHash } from 'node:crypto'
import type { SessionUser } from './auth'

export type LegacyAccountView=Readonly<{ownerId:string;sessionVersion:string}>
// Server-only: distinguishes multiple signed JWTs sharing a rolling session view.
export type LegacyAccountActor=Readonly<{view:LegacyAccountView;user:SessionUser;credentialDigest:string}>
export const legacyCredentialDigest=(token:string)=>createHash('sha256').update('ecfc:legacy-credential:v1:').update(token).digest('hex')
export function legacyAccountIssuedAt(user:SessionUser|null){
  const issued=user?.sessionIssuedAtMs??(typeof user?.iat==='number'?user.iat*1000:null)
  return typeof issued==='number'&&Number.isSafeInteger(issued)&&issued>0?new Date(issued):null
}
export function legacyAccountViewFromIssue(ownerId:string,issuedAt:Date,sessionNonce?:string){
  if(!/^[a-z0-9_-]{1,80}$/i.test(ownerId)||!Number.isSafeInteger(issuedAt.getTime())||issuedAt.getTime()<1)return null
  if(sessionNonce!==undefined&&!/^[a-f0-9-]{36}$/i.test(sessionNonce))return null
  const data=sessionNonce===undefined?'ecfc:legacy-document-view:v1:'+ownerId+':'+issuedAt.getTime():JSON.stringify(['ecfc:legacy-document-view:v2',ownerId,issuedAt.getTime(),sessionNonce])
  return Object.freeze({ownerId,sessionVersion:createHash('sha256').update(data).digest('hex')})
}
export function legacyAccountViewFromTokenClaims(user:SessionUser|null) {
  const issued=legacyAccountIssuedAt(user)
  // Stable across rolling JWT replacement; not the token or an auth credential.
  return user&&issued?legacyAccountViewFromIssue(user.id,issued,user.sessionNonce):null
}
