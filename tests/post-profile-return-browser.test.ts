import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join,resolve } from 'node:path'
import test from 'node:test'
import { chromium,webkit } from 'playwright'
import { buildFixtureBundle,productionCss,serveShell } from './fixtures/post-detail-harness'

const routeStub=`
import { useMemo,useSyncExternalStore } from 'react'
const subscribe=fn=>{window.addEventListener('popstate',fn);window.addEventListener('fixture:navigate',fn);return()=>{window.removeEventListener('popstate',fn);window.removeEventListener('fixture:navigate',fn)}}
const getUrl=()=>location.pathname+location.search+location.hash
const navigate=(method,href,options)=>{history[method]({},'',href);if(options?.scroll!==false)window.scrollTo(0,0);window.dispatchEvent(new Event('fixture:navigate'))}
export const useFixtureUrl=()=>useSyncExternalStore(subscribe,getUrl,getUrl)
export const usePathname=()=>new URL(useFixtureUrl(),location.origin).pathname
export const useSearchParams=()=>{const url=useFixtureUrl();return useMemo(()=>new URL(url,location.origin).searchParams,[url])}
export const useRouter=()=>useMemo(()=>({push:(href,options)=>navigate('pushState',href,options),replace:(href,options)=>navigate('replaceState',href,options),back:()=>history.back(),refresh:()=>{},prefetch:()=>{}}),[])
export const useParams=()=>({})
`
const entry=`
import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import {usePathname,useRouter,useSearchParams} from 'next/navigation'
import {PostReturnBoundary} from './components/PostReturnBoundary'
import {PostProfileAvatar} from './components/PostProfileAvatar'
import {UserDisplayName} from './components/UserDisplayName'
import {PostRepliesSection} from './components/PostRepliesSection'
import {ForumDiscoveryDetailController} from './components/ForumDiscoveryDetailController'
import {ForumDiscoveryDetailTopbar} from './components/ForumDiscoveryDetailTopbar'
import {ForumDiscoveryHome} from './components/ForumDiscoveryHome'
import {ProfileExperience} from './components/profile/ProfileExperience'
import {getPostBrowsingVisit} from './lib/post-return-visit'
const owner={id:'author-101',uid:101,name:'Post Author',avatarUrl:null}
const date='2026-12-26T10:00:00Z'
const row=(id,parentId,name,uid)=>({id,parentId,content:'Fixture comment '+name+' '+('text '.repeat(18)),floorNumber:parentId?null:1,likeCount:0,isPinned:false,liked:false,createdAt:date,mentions:[],author:{id:'author-'+uid,uid,nickname:name,level:1,avatarUrl:null,profile:null}})
const rows=[row('root',null,'Root Author',102),...Array.from({length:5},(_,i)=>row('child-'+(i+1),'root','Child '+(i+1),103+i))]
const profile={id:'author-107',uid:107,displayName:'Fixture profile',bio:'',avatarUrl:null,backgroundUrl:null,locationLabel:null,ipRegion:null,createdAt:new Date('2024-01-01'),followingCount:0,followersCount:0,wallVisibility:'PUBLIC',publicLiveCount:0,equippedBadge:null,equippedBadges:[],privacy:{showPosts:true,showComments:true,showBadgeHistory:true,showSalon:true,showConcertHistory:true,showCheckInMessages:true,hideSocialConnections:false},recordPreferences:[]}
function Page(){
 const path=usePathname(),router=useRouter(),query=useSearchParams()
 const [scope,setScope]=useState('viewer:viewer-fixture')
 window.fixtureChangeViewer=()=>setScope('viewer:other-viewer')
 window.fixtureNextVisit=()=>getPostBrowsingVisit(scope)
 return <><PostReturnBoundary viewerScope={scope}/><main className="app-page-content">
 {path.startsWith('/posts/')?<ForumDiscoveryDetailController postId="fixture"><div data-detail>
 <ForumDiscoveryDetailTopbar author={<><PostProfileAvatar identity={owner} className="post-detail-author-avatar"><span>PA</span></PostProfileAvatar><UserDisplayName name={owner.name} uid={owner.uid} postProfileCard={owner}/></>} backHref="/forum?sort=latest"/>
 <div style={{height:600}}>Original post content</div>
 <PostRepliesSection postId="fixture" postAuthorId="author-101" initialReplies={rows} initialReplyCount={6} currentUserId="viewer-fixture" canInteract={true} sort="floor" direction="asc" pagination={{page:Number(query.get('commentPage')||1),pageSize:10,total:20,totalPages:2}}/>
 </div></ForumDiscoveryDetailController>:path.startsWith('/user/')?<ProfileExperience profile={profile} growth={{level:1,levelName:'Fixture',experience:0,nextRequiredExp:5,progressPercent:0}} relationship={{isSelf:false,isFriend:false,isBlocked:false,isFollowed:false,hasViewer:true,friendStatus:'NONE',initialRemark:null,viewerId:'viewer-fixture'}} backgroundLikeSummary={{backgroundLikeCount:0,hasLikedBackground:false,todayBackgroundLikeUsed:0,dailyBackgroundLikeLimit:3}} canEditProfile={false}/>:
 window.fixtureFish?<ForumDiscoveryHome viewerScope={scope}/>:<article data-post-return-anchor data-post-id="fixture"><a href="/posts/fixture?commentPage=2&sort=floor&returnTo=%2Fforum%3Fsort%3Dlatest" onClick={event=>{event.preventDefault();router.push(event.currentTarget.href)}}>Open original post</a><a href="/posts/next">Next post fixture</a></article>}
 </main></>
}
window.fixtureFish=new URLSearchParams(location.search).get('fish')==='1'
history.replaceState({},'',window.fixtureFish?'/forum?sort=latest':'/forum?sort=latest')
if(window.fixtureFish)localStorage.setItem('forum-presentation-mode','fish')
history.scrollRestoration='manual'
createRoot(document.getElementById('root')).render(<Page/>)
`
const post={id:'fixture',title:'Fish fixture post',contentPreview:'Fixture post',contentImages:[],ipRegion:null,viewCount:2,likeCount:0,favoriteCount:0,replyCount:6,isPinned:false,isFeatured:false,createdAt:'2026-12-26T10:00:00Z',publishedAt:'2026-12-26T10:00:00Z',updatedAt:'2026-12-26T10:00:00Z',expiresAt:null,topics:[],likedByMe:false,favoritedByMe:false,media:[],sticker:null,mediaSummary:{imageCount:0,gifCount:0,videoCount:0},board:{name:'Forum',slug:'forum'},author:{id:'author-101',uid:101,nickname:'Post Author',displayName:'Post Author',avatarUrl:null,level:1},isArtisticTextCover:true,cover:null}
const reply=(id:string,parentId:string|null,name:string,uid:number)=>({id,parentId,content:'Fixture comment '+name+' '+('text '.repeat(35)),createdAt:post.createdAt,likeCount:0,author:{id:'author-'+uid,uid,nickname:name,displayName:name,avatarUrl:null}})
const fishRows=[reply('root',null,'Root Author',102),...Array.from({length:5},(_,i)=>reply('child-'+(i+1),'root','Child '+(i+1),103+i))]
function user(uid:number){return {id:'author-'+uid,uid,nickname:uid===101?'Post Author':uid===102?'Root Author':'Child '+(uid-102),displayName:'Verified '+uid,avatarUrl:null,bio:'Verified public bio',isOnline:false,lastActiveAt:null,createdAt:'',level:1,levelName:'Fixture',profile:null,relationshipStatus:'NONE'}}
const output=process.env.POST_PROFILE_RETURN_QA_OUTPUT

test('actual post comments profile card, history CTA/back/anchor, identity isolation and existing next chain', {skip:process.env.POST_PROFILE_RETURN_BROWSER_QA!=='1',timeout:120_000},async()=>{
 const bundle=await buildFixtureBundle(entry,new Map([[resolve('tests/fixtures/next-navigation-stub.ts'),routeStub]]))
 const css=await productionCss()+bundle.css
 if(output)await mkdir(output,{recursive:true})
 for(const [engine,provider,width] of [['chromium',chromium,1280],['webkit',webkit,390]] as const){
  const browser=await provider.launch()
  try{
   const context=await browser.newContext({viewport:{width,height:800}})
   await serveShell(context,css)
   await context.route('**/api/friends/list?**',route=>{
    const uid=Number(new URL(route.request().url()).searchParams.get('exactUid'))
    const result=uid===103?{...user(uid),id:'different-account'}:user(uid)
    return route.fulfill({json:{viewerId:'viewer-fixture',results:[result]}})
   })
   await context.route('**/api/users/*/public-modules?**',route=>route.fulfill({json:{items:[],pagination:{page:1,pageSize:18,total:0,totalPages:1},groups:[],profilePostWindow:'ALL',profilePostRevision:'fixture'}}))
   const page=await context.newPage()
   await page.goto('http://post-qa.test/')
   await page.addScriptTag({content:bundle.js})
   await page.getByRole('link',{name:'Open original post'}).click()
   await page.locator('#reply-root').waitFor()
   await page.getByRole('button',{name:/展开剩余/}).click()
   const anchor=page.locator('#reply-child-5')
   await anchor.scrollIntoViewIfNeeded()
   const top=await anchor.evaluate(node=>node.getBoundingClientRect().top)
   const initialUrl=page.url()
   const beforeNext=await page.evaluate(()=> (window as unknown as Window & {fixtureNextVisit:()=>unknown}).fixtureNextVisit())
   assert.ok(beforeNext,'the original clicked next-chain list was captured')
   await anchor.locator('button.ecfc-post-profile-avatar-trigger').click()
   const card=page.getByRole('dialog',{name:'Child 5'})
   await card.getByText('Verified public bio').waitFor()
   assert.equal(page.url(),initialUrl)
   if(output)await page.screenshot({path:join(output,engine+'-comment-card.png')})
   await page.keyboard.press('Escape')
   await card.waitFor({state:'detached'})
   await page.waitForFunction(()=>!history.state?.__ecfcPostProfileModal)
   assert.equal(page.url(),initialUrl)
   await anchor.locator('button.ecfc-post-profile-name-trigger').click()
   await card.getByText('Verified public bio').waitFor()
   await card.getByRole('link',{name:'查看主页'}).click()
   await page.waitForURL('**/user/00107')
   assert.equal(new URL(page.url()).search,'')
   await page.getByRole('link',{name:'返回',exact:true}).click()
   await page.waitForURL(initialUrl)
   await anchor.waitFor()
   await page.waitForFunction(expected=>Math.abs(document.getElementById('reply-child-5')!.getBoundingClientRect().top-expected)<=5,top)
   assert.deepEqual(await page.evaluate(()=> (window as unknown as Window & {fixtureNextVisit:()=>unknown}).fixtureNextVisit()),beforeNext)
   await page.locator('#reply-child-1 button.ecfc-post-profile-avatar-trigger').click()
   await page.getByRole('alert').filter({hasText:'该用户资料暂不可查看。'}).waitFor()
   assert.equal(await page.getByRole('link',{name:'查看主页'}).count(),0)
   await page.keyboard.press('Escape')
   await page.waitForFunction(()=>!history.state?.__ecfcPostProfileModal)
   await page.locator('#reply-root button.ecfc-post-profile-avatar-trigger').first().click()
   await page.getByRole('dialog',{name:'Root Author'}).getByRole('link',{name:'查看主页'}).click()
   await page.waitForURL('**/user/00102')
   await page.evaluate(()=>history.back())
   await page.waitForURL(initialUrl)
   await anchor.waitFor()
   await page.locator('#reply-root button.ecfc-post-profile-avatar-trigger').first().click()
   await page.getByRole('dialog',{name:'Root Author'}).getByText('Verified public bio').waitFor()
   await page.evaluate(()=> (window as unknown as Window & {fixtureChangeViewer:()=>void}).fixtureChangeViewer())
   await page.getByRole('dialog',{name:'Root Author'}).waitFor({state:'detached'})
   assert.equal(await page.getByRole('link',{name:'查看主页'}).count(),0)
   await context.close()
  }finally{await browser.close()}
 }
})

test('actual desktop fish preview returns with hash, expanded comment and inner scroll after profile CTA',{
 skip:process.env.POST_PROFILE_RETURN_BROWSER_QA!=='1',timeout:120_000
},async()=>{
 const bundle=await buildFixtureBundle(entry,new Map([[resolve('tests/fixtures/next-navigation-stub.ts'),routeStub]]))
 const css=await productionCss()+bundle.css
 for(const [engine,provider] of [['chromium',chromium],['webkit',webkit]] as const){
  const browser=await provider.launch()
  try{
   const context=await browser.newContext({viewport:{width:1280,height:850}})
   await context.route('http://post-qa.test/?fish=1',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="root"></div>'}))
   await context.route('**/api/forum/discover',route=>route.fulfill({json:{mode:'latest',posts:[post],boards:[],selectedBoard:null,trendingTopics:[],permissions:{canCreatePost:false,canCreateAnnouncement:false},nextCursor:null,hasMore:false,feedSeed:'fixture'}}))
   await context.route('**/api/posts/fixture',route=>route.fulfill({json:{post:{id:post.id,title:post.title,content:post.contentPreview,richContent:null,likeCount:0,favoriteCount:0,replyCount:6,viewCount:2,createdAt:post.createdAt,updatedAt:post.updatedAt,expiresAt:null,topics:[],media:[],replies:fishRows}}}))
   await context.route('**/api/friends/list?**',route=>route.fulfill({json:{viewerId:'viewer-fixture',results:[user(Number(new URL(route.request().url()).searchParams.get('exactUid')))]}}))
   await context.route('**/api/users/*/public-modules?**',route=>route.fulfill({json:{items:[],pagination:{page:1,pageSize:18,total:0,totalPages:1},groups:[],profilePostWindow:'ALL',profilePostRevision:'fixture'}}))
   const page=await context.newPage()
   await page.goto('http://post-qa.test/?fish=1')
   await page.addScriptTag({content:bundle.js})
   await page.locator('.fish-mode-post-content').click()
   await page.waitForURL('**/#fish-post=fixture'.replace('/#','#'))
   const preview=page.locator('.fish-mode-preview-drawer')
   await preview.getByRole('button',{name:/查看全部/}).click()
   const anchor=preview.locator('#fish-mode-reply-child-5')
   await anchor.scrollIntoViewIfNeeded()
   const top=await anchor.evaluate(node=>node.getBoundingClientRect().top-node.closest('.fish-mode-preview-body')!.getBoundingClientRect().top)
   const original=page.url()
   await anchor.locator('button.ecfc-post-profile-avatar-trigger').click()
   const card=page.getByRole('dialog',{name:'Child 5'})
   await card.getByRole('link',{name:'查看主页'}).click()
   await page.waitForURL('**/user/00107')
   await page.getByRole('link',{name:'返回',exact:true}).click()
   await page.waitForURL(original)
   await anchor.waitFor()
   await page.waitForFunction(expected=>{const node=document.getElementById('fish-mode-reply-child-5');return Boolean(node&&Math.abs(node.getBoundingClientRect().top-node.closest('.fish-mode-preview-body')!.getBoundingClientRect().top-expected)<=5)},top)
   if(output)await page.screenshot({path:join(output,engine+'-fish-return.png')})
   await preview.getByRole('button',{name:'关闭帖子预览'}).click()
   await page.waitForFunction(()=>!location.hash)
   await context.close()
  }finally{await browser.close()}
 }
})
