/** Browser-safe, read-only contract for the dedicated private suggestion program. */
export const SUGGESTION_CONFIRMATION='投稿通过审核后可获得对应分区奖励。若与他人已投稿内容大体重复，可能无法获得奖励。是否确认投稿？'
export const SUGGESTION_MAX_IMAGES=9
export const SUGGESTION_MAX_IMAGE_BYTES=10*1024*1024
export const SUGGESTION_IMAGE_ACCEPT='image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.gif,.heic,.heif'
export type SuggestionSection={id:string;name:string;description:string;enabled:boolean;rewardPoints:number;badgeId:string|null;version:number;sortOrder:number}
export type SuggestionImage={id:string;mimeType:string;size:number}
export type SuggestionCounts={total:number;approved:number;sections:Record<string,{total:number;approved:number}>}
export type SuggestionSubmission={id:string;sectionId:string;sectionName:string;ruleVersion:number;body:string;rewardPoints:number;badgeId:string|null;badgeRewardFulfilled:boolean;status:'PENDING'|'APPROVED'|'REJECTED';submittedAt:string;reviewedAt:string|null;rejectReason:string|null;rewardedAt:string|null;Images:SuggestionImage[]}
export type SuggestionBadge={id:string;name:string}
export type SuggestionPagination={page:number;pageSize:number;total:number;totalPages:number}
export type SuggestionProgram={enabled:boolean;title:string;description:string;sections:SuggestionSection[];badges:SuggestionBadge[];counts:SuggestionCounts;submissions:SuggestionSubmission[];pagination:SuggestionPagination}
export type SuggestionAdminSubmission=SuggestionSubmission&{User:{uid:number;nickname:string};selfOwned:boolean;userCounts?:SuggestionCounts;reviewedByUid:number|null}
export type SuggestionAdminProgram={enabled:boolean;title:string;sections:SuggestionSection[];badges:SuggestionBadge[];submissions:SuggestionAdminSubmission[];pagination:SuggestionPagination}
export function suggestionImageHref(activityId:string,imageId:string,admin=false){
  return '/api/topic-suggestions/'+encodeURIComponent(activityId)+'/images/'+encodeURIComponent(imageId)+(admin?'?admin=1':'')
}
export function suggestionRequestKey(){
  return Array.from(crypto.getRandomValues(new Uint8Array(24)),byte=>byte.toString(16).padStart(2,'0')).join('')
}
export function suggestionRewardLabel(points:number,badgeId:string|null,badges:SuggestionBadge[]){
  return points.toLocaleString('zh-CN')+' 挂号费'+(badgeId?' + 勋章 '+(badges.find(badge=>badge.id===badgeId)?.name||'指定勋章'):'')
}
export function suggestionDate(value:string|null){
  return value?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'}).format(new Date(value)):'—'
}
