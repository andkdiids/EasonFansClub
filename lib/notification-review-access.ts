import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { type AdminPermissionKey } from '@/lib/admin-permission-config'
import { VOICE_REPORT_AGGREGATE_KEY } from '@/lib/voice-comment-notification-keys'
import { POST_REVIEW_AGGREGATE_KEY } from '@/lib/post-review-aggregate'

/** Review-center notification authorization, not navigation permission. Never
 * use cached "has any admin permission" to authorize historical notice data.
 * Read once for each operation; the sorted scope is part of the summary key. */
const rules = [
  { permission:'post_manage', keys:['post-review:',POST_REVIEW_AGGREGATE_KEY], links:['/admin/posts/review'], types:['post','posts'] },
  { permission:'post_manage', keys:['salon-review:'], links:['/admin/salon'], types:['salon'] },
  { permission:'studio_manage', keys:['creator-review:'], links:['/admin/studio'], types:['creation','studio'] },
  { permission:'avatar_frame_manage', keys:['avatar-frame-review:','frame-review:'], links:['/admin/avatar-frame-market/review'], types:['creation','studio'] },
  { permission:'music_manage', keys:['concert-review:'], links:['/admin/music/concerts/contributions'], types:['concert','contribution','contributions'] },
  { permission:'sticker_manage', keys:['sticker-pack-review:','sticker-pack-resubmit:'], links:['/admin/stickers'], types:['sticker','stickers'] },
  { permission:'today_manage', keys:['today-review:'], links:['/admin/today'], types:['today'] },
] as const
type Rule = typeof rules[number]
export type NotificationReviewAccess = ReadonlySet<AdminPermissionKey>
export async function getNotificationReviewAccess(userId:string):Promise<NotificationReviewAccess> {
  const user=await prisma.user.findUnique({where:{id:userId},select:{role:true,status:true,isDeleted:true,AdminPermission:{where:{enabled:true},select:{permissionKey:true}}}})
  if(!user||user.isDeleted||user.status!=='ACTIVE'||!['ADMIN','SUPER_ADMIN'].includes(user.role))return new Set()
  const keys:AdminPermissionKey[]=[...rules.map(rule=>rule.permission),'voice_review']
  return new Set(keys.filter(key=>user.role==='SUPER_ADMIN'||user.AdminPermission.some(row=>row.permissionKey===key)))
}
export function notificationReviewAccessKey(scope:NotificationReviewAccess){return [...scope].sort().join(',')}

const keyWhere=(key:string):Prisma.NotificationWhereInput=>({key:key===POST_REVIEW_AGGREGATE_KEY?{not:null,equals:key}:{not:null,startsWith:key}})
const keySql=(key:string)=>key===POST_REVIEW_AGGREGATE_KEY?Prisma.sql`COALESCE(n.\`key\`,'') = ${key}`:Prisma.sql`COALESCE(n.\`key\`,'') LIKE ${key+'%'}`
const linkWhere=(value:string,suffix:string):Prisma.NotificationWhereInput=>({OR:[{link:{not:null,equals:value}},{link:{not:null,startsWith:value+suffix}}]})
const linkSql=(value:string,suffix:string)=>Prisma.sql`(COALESCE(n.link,'') = ${value} OR COALESCE(n.link,'') LIKE ${value+suffix+'%'})`
const ruleLinks=(r:Rule)=>[...r.links.flatMap(link=>[[link,'?'] as const,...(['/admin/salon','/admin/studio','/admin/music/concerts/contributions'].includes(link)?[[link,'/'] as const]:[])])]
// Canonical writers put type first; historical query ordering is also accepted
// with a verified source key. Both forms constrain the exact type token, not a
// substring such as "concertExtra".
const canonicalTypeWhere=(type:string):Prisma.NotificationWhereInput=>({OR:[
  linkWhere('/admin/review?type='+type,'&'),
  {AND:[{link:{not:null,startsWith:'/admin/review?'}},{OR:[{link:{contains:'&type='+type+'&'}},{link:{endsWith:'&type='+type}}]}]},
]})
const canonicalTypeSql=(type:string)=>Prisma.sql`(${linkSql('/admin/review?type='+type,'&')} OR (COALESCE(n.link,'') LIKE '/admin/review?%' AND (COALESCE(n.link,'') LIKE ${'%&type='+type+'&%'} OR COALESCE(n.link,'') LIKE ${'%&type='+type})))`
const canonicalAdminWhere:Prisma.NotificationWhereInput={type:'ADMIN',...linkWhere('/admin/review','?')}
const canonicalAdminSql=Prisma.sql`(n.type = 'ADMIN' AND ${linkSql('/admin/review','?')})`
const targetParams:Record<string,string[]>={
  '/admin/posts/review':['postId','targetId'],
  '/admin/salon':['postId','targetId'],
  '/admin/studio':['projectId','targetId'],
  '/admin/stickers':['packId','targetId'],
  '/admin/today':['eventId','targetId'],
  '/admin/music/concerts/contributions':['submission','targetId'],
  '/admin/avatar-frame-market/review':['targetId','submissionId'],
}
function legacyTargetWhere(link:string):Prisma.NotificationWhereInput {
  if(link==='/admin/posts/review')return linkWhere(link,'?')
  return {AND:[{link:{not:null,startsWith:link+'?'}},{OR:(targetParams[link]||[]).flatMap(name=>[{link:{startsWith:link+'?'+name+'='}},{link:{contains:'&'+name+'='}}])}]}
}
function legacyTargetSql(link:string){
  if(link==='/admin/posts/review')return linkSql(link,'?')
  return Prisma.sql`(COALESCE(n.link,'') LIKE ${link+'?%'} AND (${Prisma.join((targetParams[link]||[]).flatMap(name=>[
    Prisma.sql`COALESCE(n.link,'') LIKE ${link+'?'+name+'=%'}`,
    Prisma.sql`COALESCE(n.link,'') LIKE ${'%&'+name+'=%'}`
  ]),' OR ')}))`
}
const allLegacyTargets=[...new Set(rules.flatMap(rule=>[...rule.links]))]
const ambiguousCreation=(rule:Rule)=>rule.permission==='studio_manage'||rule.permission==='avatar_frame_manage'
const noKey:Prisma.NotificationWhereInput={OR:[{key:null},{key:''}]}
function keylessMatchWhere(rule:Rule):Prisma.NotificationWhereInput {
  // Studio and frame share a unified review URL but are different grants.
  // Never infer which creative source it was merely from the generic URL.
  if(ambiguousCreation(rule))return {id:{in:[]}}
  return {AND:[noKey,{OR:[
    ...rule.links.map(legacyTargetWhere),
    ...rule.types.map(type=>({AND:[linkWhere('/admin/review?type='+type,'&'),{link:{not:{contains:'&type='}}}]} as Prisma.NotificationWhereInput)),
  ]}]}
}
function keylessMatchSql(rule:Rule){
  if(ambiguousCreation(rule))return Prisma.sql`0=1`
  return Prisma.sql`(COALESCE(n.\`key\`,'')='' AND (${Prisma.join([
    ...rule.links.map(legacyTargetSql),
    ...rule.types.map(type=>Prisma.sql`(${linkSql('/admin/review?type='+type,'&')} AND COALESCE(n.link,'') NOT LIKE '%&type=%')`)
  ],' OR ')}))`
}
// Current administrator REVIEW records require a known source key and route;
// lost-link REVIEW can recover by key. Old exact unambiguous queue targets
// without a key are supported. Conflicting known key/route fail closed.
function ruleMatchWhere(rule:Rule):Prisma.NotificationWhereInput {
  return {AND:[{type:{in:['REVIEW','ADMIN']}},{OR:[
    {AND:[{OR:rule.keys.map(keyWhere)},{OR:[...ruleLinks(rule).map(([link,suffix])=>linkWhere(link,suffix)),...rule.types.map(canonicalTypeWhere),{type:'REVIEW',OR:[{link:null},{link:''}]}]}]},
    keylessMatchWhere(rule),
  ]}]}
}
function ruleMatchSql(rule:Rule) {
  return Prisma.sql`(n.type IN ('REVIEW','ADMIN') AND (((${Prisma.join(rule.keys.map(keySql),' OR ')}) AND (${Prisma.join([...ruleLinks(rule).map(([link,suffix])=>linkSql(link,suffix)),...rule.types.map(canonicalTypeSql)],' OR ')} OR (n.type='REVIEW' AND COALESCE(n.link,'')=''))) OR ${keylessMatchSql(rule)}))`
}
export function legacyReviewClassWhere():Prisma.NotificationWhereInput {
  // Even a recognizable old ADMIN target with a missing/conflicting key
  // must not fall through to the ordinary System category.
  return {OR:[canonicalAdminWhere,{type:'ADMIN',OR:allLegacyTargets.map(legacyTargetWhere)},...rules.map(rule=>({AND:[{type:'ADMIN'},ruleMatchWhere(rule)]} as Prisma.NotificationWhereInput))]}
}
export function legacyReviewClassSql(){return Prisma.sql`(${canonicalAdminSql} OR (n.type='ADMIN' AND (${Prisma.join([...allLegacyTargets.map(legacyTargetSql),...rules.map(ruleMatchSql)],' OR ')})))`}
export function notificationReviewVisibilityWhere(scope:NotificationReviewAccess):Prisma.NotificationWhereInput {
  const knownLegacy=legacyReviewClassWhere()
  return {AND:[
    {OR:[{NOT:{OR:[{type:'REVIEW'},knownLegacy]}},...rules.filter(rule=>scope.has(rule.permission)).map(ruleMatchWhere)]},
    ...(scope.has('voice_review')?[]:[{OR:[{key:null},{key:{not:VOICE_REPORT_AGGREGATE_KEY}}]}]),
  ]}
}
export function notificationReviewVisibilitySql(scope:NotificationReviewAccess) {
  const allowed=rules.filter(rule=>scope.has(rule.permission)).map(ruleMatchSql)
  return Prisma.sql`AND (NOT (n.type='REVIEW' OR ${legacyReviewClassSql()}) ${allowed.length?Prisma.sql`OR (${Prisma.join(allowed,' OR ')})`:Prisma.empty})
    ${scope.has('voice_review')?Prisma.empty:Prisma.sql`AND COALESCE(n.\`key\`,'') <> ${VOICE_REPORT_AGGREGATE_KEY}`}`
}
