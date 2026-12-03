import assert from 'node:assert/strict'
import test from 'node:test'
import { addFeedCommentPreviews } from '../lib/anywhere-door/feed-preview'
import { decodeSocialCommentCursor, type SocialPostView } from '../lib/social-posts'

const post: SocialPostView = { id:'p', externalId:'p', shortcode:null, permalink:null, authorUsername:'local', authorAvatarUrl:null, caption:null, publishedAt:'2026-11-28T00:00:00Z', media:[], mediaType:'TEXT', likeCount:0, commentCount:5, viewerLiked:false }
type Database = NonNullable<Parameters<typeof addFeedCommentPreviews>[2]>
const root = (i:number) => ({id:'c'+i,content:'comment '+i,createdAt:new Date('2026-11-28T00:00:00Z'),authorId:i%2?'other':'viewer',author:{id:i%2?'other':'viewer',nickname:'院友'},_count:{replies:i}})
test('empty feed does not read comment relations',async()=>{
 let calls=0
 const database={socialPost:{findMany:async()=>{calls++;return[]}}} as unknown as Database
 assert.deepEqual(await addFeedCommentPreviews([],'viewer',database),[]);assert.equal(calls,0)
})
test('bounded batch preserves feed order and limits roots with continuation and permissions',async()=>{
 const calls:unknown[]=[]
 const database={socialPost:{findMany:async(query:unknown)=>{calls.push(query);return[{id:'p',comments:[0,1,2,3].map(root)},{id:'q',comments:[]}]}}} as unknown as Database
 const result=await addFeedCommentPreviews([{...post,id:'q'},post],'viewer',database)
 assert.equal(calls.length,1)
 const query=calls[0] as {where:{id:{in:string[]};status:string};select:{comments:{take:number;where:unknown;orderBy:unknown}}}
 assert.deepEqual(query.where,{id:{in:['q','p']},status:'READY'});assert.equal(query.select.comments.take,4)
 assert.deepEqual(query.select.comments.where,{parentId:null,deletedAt:null})
 assert.deepEqual(query.select.comments.orderBy,[{createdAt:'asc'},{id:'asc'}])
 assert.deepEqual(result.map(p=>p.id),['q','p']);assert.deepEqual(result[0].commentsPreview,[])
 assert.equal(result[0].commentsPreviewNextCursor,null);assert.equal(result[1].commentsPreview.length,3)
 assert.deepEqual(result[1].commentsPreview.map(c=>c.canDelete),[true,false,true]);assert.equal(result[1].commentsPreview[2].replyCount,2)
 assert.deepEqual(result[1].commentsPreview[0].replies,[])
 assert.deepEqual(decodeSocialCommentCursor(result[1].commentsPreviewNextCursor),{id:'c2',createdAt:'2026-11-28T00:00:00.000Z'})
 assert.equal(post.commentCount,5);assert.ok(!Object.hasOwn(post,'commentsPreview'))
})
test('three roots have no cursor and absent/hidden rows cannot expose comments',async()=>{
 const database={socialPost:{findMany:async()=>[{id:'p',comments:[0,1,2].map(root)}]}} as unknown as Database
 const result=await addFeedCommentPreviews([post,{...post,id:'missing'}],'other',database)
 assert.equal(result[0].commentsPreviewNextCursor,null);assert.deepEqual(result[1].commentsPreview,[])
 assert.deepEqual(result[0].commentsPreview.map(c=>c.canDelete),[false,true,false])
})
