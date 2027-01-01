/** Policy candidate: mutual follows and a recipient's active fan are free to message.
 * A one-way follower gets one opening message until the followed user sends a valid reply.
 * No edge, blocked or inactive pairs never gain a send permission through old messages. */
export type RelationFacts = { blocked: boolean; active: boolean; following: boolean; followedBy: boolean; openingUsed: boolean; peerHasConsented: boolean }
export type Permission = {allowed:true;mode:'NORMAL'|'FIRST'}|{allowed:false;mode:'DENIED';code:'BLOCKED'|'NOT_FRIEND'|'QUOTA_USED'}
export function decideMessagePermission(f: RelationFacts): Permission {
  if (f.blocked || !f.active) return { allowed:false, mode:'DENIED', code:'BLOCKED' }
  if (f.followedBy || (f.following && f.peerHasConsented)) return { allowed:true, mode:'NORMAL' }
  if (f.following && !f.openingUsed) return { allowed:true, mode:'FIRST' }
  return { allowed:false, mode:'DENIED', code:f.following ? 'QUOTA_USED' : 'NOT_FRIEND' }
}