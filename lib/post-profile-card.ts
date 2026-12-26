export type PostProfileIdentity={id:string;uid:number;name:string;avatarUrl?:string|null}
export const POST_PROFILE_CARD_EVENT='ecfc:post-profile-card'
export function validPostProfileIdentity(identity:PostProfileIdentity|undefined|null):identity is PostProfileIdentity{
  return Boolean(identity&&typeof identity.id==='string'&&/^[A-Za-z0-9_-]{1,191}$/.test(identity.id)&&Number.isSafeInteger(identity.uid)&&identity.uid>0&&identity.uid<=2147483647)
}
export function showPostProfileCard(identity:PostProfileIdentity,trigger:HTMLElement){
  if(!validPostProfileIdentity(identity))return
  window.dispatchEvent(new CustomEvent(POST_PROFILE_CARD_EVENT,{detail:{identity,trigger}}))
}
