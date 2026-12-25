import { createHash } from 'node:crypto'
import { normalizeRichTextImageSrc, validateRichPostContent, MAX_POST_PLAIN_TEXT_LENGTH, type RichTextContent, type RichTextBlockNode, type RichTextInlineNode } from '@/lib/rich-text'
import { collectPostTopicNames, normalizeTopicKey, MAX_POST_TOPICS } from '@/lib/post-topics'
import { publicImageUrl, storedImageUrl } from '@/lib/images'

type Visibility = 'PUBLIC' | 'PRIVATE'
export type RejectedRecoveryMedia = Readonly<{id:string; type:'IMAGE'|'VIDEO'|'LIVE_PHOTO'; url:string; livePhotoId:string|null}>
export type RejectedRecoverySource = Readonly<{
  postId:string
  authorId:string
  updatedAt:string
  title:string
  content:string
  richContent:unknown
  boardId:string
  visibility:Visibility
  media:readonly RejectedRecoveryMedia[]
  topicNames:readonly string[]
  immutable:Readonly<{
    publicationStatus:string
    scheduledPublishAt:string|null
    expiryType:string|null
    expiresAt:string|null
    stickerId:string|null
    pollId:string|null
    concertShowId:string|null
    contentType:string
  }>
}>
export type RejectedRecoverySnapshot = {
  schema:1
  sourceToken:string
  title:string
  content:string
  richContent:RichTextContent|null
  boardId:string
  visibility:Visibility
  attachmentIds:string[]
  removedAttachmentIds:string[]
  topicNames:string[]
  immutable:RejectedRecoverySource['immutable']
}
type Result = {status:'valid'; snapshot:RejectedRecoverySnapshot; changed:boolean} |
  {status:'invalid'|'conflict'; reason:string}

const id = /^[A-Za-z0-9_-]{1,191}$/
const fields=['sourceToken','title','content','richContent','boardId','visibility','attachmentIds','removedAttachmentIds','topicNames'] as const
const mediaKinds=new Set(['IMAGE','VIDEO','LIVE_PHOTO'])
const embeddedMarker=/\[\[(?:content-image|live-photo):[^\]]*\]\]/gu
const markup=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u
const normalizeText=(text:string)=>text.replace(/\r\n?/g,'\n').trim()
const isRecord=(value:unknown):value is Record<string,unknown>=>!!value && typeof value==='object'&&!Array.isArray(value)
const strings=(items:unknown,max:number,valid:(v:string)=>boolean):items is string[]=>
  Array.isArray(items) && items.length<=max && items.every(x=>typeof x==='string' && valid(x))
const unique=(values:readonly string[])=>new Set(values).size===values.length
const topicKeys=(values:readonly string[])=>[...new Set(values.map(normalizeTopicKey))].sort()
const mediaRef=(src:string)=> normalizeRichTextImageSrc(storedImageUrl(src) || src)
function visitBlocks(blocks:RichTextBlockNode[], visit:(node:RichTextInlineNode)=>RichTextInlineNode):RichTextBlockNode[] {
  return blocks.map(block=>{
    if(block.type==='paragraph'||block.type==='heading')return block.content ? {...block,content:block.content.map(visit)} : block
    if(block.type==='listItem'||block.type==='blockquote')return block.content ? {...block,content:visitBlocks(block.content,visit)} : block
    if(block.type==='orderedList'||block.type==='bulletList')return block.content ? {...block,content:visitBlocks(block.content,visit) as typeof block.content} : block
    return block
  })
}
function referenceKey(node:RichTextInlineNode){
  switch(node.type){
    case 'postReference':return 'post:'+node.attrs.postId
    case 'userMention':return 'user:'+node.attrs.userId
    case 'activityReference':return 'activity:'+node.attrs.activityId
    case 'materialReference':return 'material:'+node.attrs.materialId
    case 'musicReference':return 'music:'+node.attrs.songId
    default:return null
  }
}
export function rejectedRecoverySourceToken(source:RejectedRecoverySource):string {
  // Same post revision is not alone sufficient: attachment conversions can edit
  // PostMedia in place. Bind the full ordered inventory and immutable settings too.
  return createHash('sha256').update(JSON.stringify([
    'rejected-recovery-snapshot/v1',source.postId,source.authorId,source.updatedAt,source.title,source.content,source.richContent,
    source.boardId,source.visibility,source.media.map(m=>[m.id,m.type,m.url,m.livePhotoId]),[...source.topicNames].sort(),
    Object.entries(source.immutable).sort(([a],[b])=>a.localeCompare(b)),
  ])).digest('hex')
}
/** Never take source, allowed boards or owner identity from the HTTP body.
 * The restricted first writer supports existing, authenticated post assets.
 * Additions need a durable authorized upload claim; a CDN URL alone is not one. */
export function validateRejectedRecoverySnapshot(input:unknown,source:RejectedRecoverySource,allowedBoardIds:ReadonlySet<string>):Result {
  if(!isRecord(input)||Object.keys(input).length!==fields.length||fields.some(key=>!Object.hasOwn(input,key)))return {status:'invalid',reason:'INCOMPLETE_SNAPSHOT'}
  const sourceToken=rejectedRecoverySourceToken(source)
  if(input.sourceToken!==sourceToken)return {status:'conflict',reason:'STALE_SOURCE'}
  if(typeof input.title!=='string'||input.title.length>120||markup.test(input.title)||
     typeof input.content!=='string'||input.content.length>MAX_POST_PLAIN_TEXT_LENGTH||markup.test(input.content)||
     typeof input.boardId!=='string'||!id.test(input.boardId)||(input.boardId!==source.boardId&&!allowedBoardIds.has(input.boardId))||
     (input.visibility!=='PUBLIC'&&input.visibility!=='PRIVATE'))return {status:'invalid',reason:'INVALID_TEXT_OR_SETTINGS'}
  const inventory = new Set(source.media.map(m=>m.id))
  if(inventory.size!==source.media.length||source.media.some(m=>!mediaKinds.has(m.type)))return {status:'conflict',reason:'UNSUPPORTED_SOURCE_MEDIA'}
  // Explicitly partition every original row. Missing video/live rows must not
  // look like intentional removal, and URLs or alien IDs never qualify.
  if(!strings(input.attachmentIds,inventory.size,v=>inventory.has(v))||
     !strings(input.removedAttachmentIds,inventory.size,v=>inventory.has(v))||
     !unique([...input.attachmentIds,...input.removedAttachmentIds])||
     input.attachmentIds.length+input.removedAttachmentIds.length!==inventory.size)return {status:'invalid',reason:'UNCONFIRMED_MEDIA_INVENTORY'}

  const title=normalizeText(input.title)
  let content=normalizeText(input.content)
  const original=source.richContent==null ? null : validateRichPostContent(source.richContent)
  if(original && !original.valid)return {status:'conflict',reason:'UNSUPPORTED_SOURCE_RICH_CONTENT'}
  const rich=input.richContent===null ? null : validateRichPostContent(input.richContent)
  if((rich&&!rich.valid)||(!rich&&original))return {status:'invalid',reason:'INVALID_OR_MISSING_RICH_CONTENT'}
  let richContent:RichTextContent|null=null
  const approvedUrls=new Map<string,string>()
  const allowUrl=(src:string)=>{
    const key=mediaRef(src)
    if(key)approvedUrls.set(key,src)
    const publicKey=publicImageUrl(src)
    if(publicKey)approvedUrls.set(publicKey,src)
  }
  source.media.filter(m=>m.type==='IMAGE').forEach(m=>allowUrl(m.url))
  const approvedReferences=new Map<string,RichTextInlineNode>()
  if(original?.valid)visitBlocks(original.value.content,node=>{
    if(node.type==='image')allowUrl(node.attrs.src)
    const key=referenceKey(node)
    if(key)approvedReferences.set(key,node)
    return node
  })
  if(rich?.valid){
    if(content!==normalizeText(rich.plainText))return {status:'invalid',reason:'RICH_TEXT_MISMATCH'}
    let forbidden=false
    richContent={type:'doc',content:visitBlocks(rich.value.content,node=>{
      if(node.type==='image'){
        const src=approvedUrls.get(mediaRef(node.attrs.src) || '')
        if(!src){forbidden=true;return node}
        return {...node,attrs:{...node.attrs,src}}
      }
      const key=referenceKey(node)
      if(!key)return node
      const trusted=approvedReferences.get(key)
      if(!trusted)forbidden=true
      return trusted||node
    })}
    if(forbidden)return {status:'invalid',reason:'UNVERIFIED_RICH_MEDIA_OR_REFERENCE'}
    const finalized=validateRichPostContent(richContent)
    if(!finalized.valid)return {status:'invalid',reason:'CANONICAL_RICH_TEXT_INVALID'}
    richContent=finalized.value
    content=normalizeText(finalized.plainText)
  }
  // Legacy markers are not arbitrary attachment upload URLs. Legacy body inline
  // media must remain intact until the composer can explicitly restore it.
  const oldMarkers=[...source.content.matchAll(embeddedMarker)].map(m=>m[0])
  const newMarkers=[...content.matchAll(embeddedMarker)].map(m=>m[0])
  if(JSON.stringify(oldMarkers)!==JSON.stringify(newMarkers))return {status:'invalid',reason:'LEGACY_MEDIA_MISMATCH'}
  if(!Array.isArray(input.topicNames)||input.topicNames.length>MAX_POST_TOPICS)return {status:'invalid',reason:'INVALID_TOPICS'}
  let topicNames:string[]
  try{topicNames=collectPostTopicNames({content,richContent,topicNames:input.topicNames})}
  catch{return {status:'invalid',reason:'INVALID_TOPICS'}}
  const snapshot:RejectedRecoverySnapshot={schema:1,sourceToken,title,content,richContent,boardId:input.boardId,visibility:input.visibility,
    attachmentIds:input.attachmentIds,removedAttachmentIds:[...input.removedAttachmentIds].sort(),topicNames,immutable:source.immutable}
  const originalBody=original?.valid ? normalizeText(original.plainText) : normalizeText(source.content)
  const changed=title!==normalizeText(source.title)||content!==originalBody||
    JSON.stringify(richContent)!==JSON.stringify(original?.valid ? original.value:null)||
    snapshot.boardId!==source.boardId||snapshot.visibility!==source.visibility||
    JSON.stringify(snapshot.attachmentIds)!==JSON.stringify(source.media.map(m=>m.id))||
    JSON.stringify(topicKeys(snapshot.topicNames))!==JSON.stringify(topicKeys(source.topicNames))
  return {status:'valid',snapshot,changed}
}
