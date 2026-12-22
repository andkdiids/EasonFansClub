import { createHash } from 'node:crypto'
import type { SessionUser } from './auth'

export type LegacyAccountView=Readonly<{ownerId:string;sessionVersion:string}>
export type LegacyAccountActor=Readonly<{view:LegacyAccountView;user:SessionUser}>
export function legacyAccountViewFromTokenClaims(user:SessionUser|null) {
  if(!user||!(/^[a-z0-9_-]{1,80}$/i.test(user.id)))return null
  const issued=user.sessionIssuedAtMs??(typeof user.iat==='number'?user.iat*1000:null)
  if(typeof issued!=='number'||!Number.isSafeInteger(issued)||issued<1)return null
  // Stable across rolling JWT replacement; not the token or an auth credential.
  return Object.freeze({ownerId:user.id,sessionVersion:createHash('sha256').update('ecfc:legacy-document-view:v1:'+user.id+':'+issued).digest('hex')})
}
