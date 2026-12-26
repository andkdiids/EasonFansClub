'use client'

import { useEffect,useState } from 'react'
import { usePathname,useRouter } from 'next/navigation'
import { FriendProfileCard } from '@/components/FriendProfileCard'
import type { FriendDockUser } from '@/lib/friend-types'
import { POST_PROFILE_CARD_EVENT,validPostProfileIdentity,type PostProfileIdentity } from '@/lib/post-profile-card'
import { beginPostProfileCard,closePostProfileCard,preparePostProfileNavigation } from '@/lib/post-profile-return'
import { formatUid } from '@/lib/uid'

type Selection={identity:PostProfileIdentity;bookmark:number|null;scope:string}

export function PostProfileCardHost({viewerScope}:Readonly<{viewerScope:string}>){
  const router=useRouter(), pathname=usePathname()
  const viewerId=viewerScope.startsWith('viewer:')?viewerScope.slice(7):null
  const [selected,setSelected]=useState<Selection|null>(null)
  const [friend,setFriend]=useState<FriendDockUser|null>(null)
  const [error,setError]=useState('')
  const [retry,setRetry]=useState(0)
  useEffect(()=>{
    function open(event:Event){
      const {identity,trigger}=(event as CustomEvent<{identity:PostProfileIdentity;trigger:HTMLElement}>).detail||{}
      if(!validPostProfileIdentity(identity)||!(trigger instanceof HTMLElement)||!trigger.isConnected)return
      if(document.querySelector('.friend-profile-card-layer'))return
      setFriend(null);setError('')
      const bookmark=beginPostProfileCard(viewerScope,`/user/${formatUid(identity.uid)}`,trigger)
      setSelected({identity,bookmark,scope:viewerScope})
    }
    const clear=()=>{setSelected(null);setFriend(null);setError('')}
    window.addEventListener(POST_PROFILE_CARD_EVENT,open)
    window.addEventListener('ecfc:navigation-cleared',clear)
    return ()=>{window.removeEventListener(POST_PROFILE_CARD_EVENT,open);window.removeEventListener('ecfc:navigation-cleared',clear)}
  },[viewerScope])
  useEffect(()=>{setSelected(null);setFriend(null);setError('')},[pathname,viewerScope])
  useEffect(()=>{
    if(!selected||selected.scope!==viewerScope||!viewerId)return
    const controller=new AbortController(),identity=selected.identity
    setFriend(null);setError('')
    void fetch('/api/friends/list?exactUid='+encodeURIComponent(identity.uid),{cache:'no-store',signal:controller.signal})
      .then(async response=>{
        if(!response.ok)throw new Error(response.status===401?'登录已失效，请重新登录。':'暂时无法加载用户资料。')
        const data=await response.json() as {viewerId?:string;results?:FriendDockUser[]}
        if(controller.signal.aborted)return
        if(data.viewerId!==viewerId)throw new Error('当前账号已更换，请刷新页面。')
        const result=data.results?.find(item=>item.id===identity.id&&item.uid===identity.uid)
        if(!result||!result.relationshipStatus||result.relationshipStatus==='BLOCKED')throw new Error('该用户资料暂不可查看。')
        setFriend({...result,profile:result.profile?{...result.profile,bio:result.bio}:null})
      }).catch(reason=>{if(!controller.signal.aborted)setError(reason instanceof Error?reason.message:'暂时无法加载用户资料。')})
    return ()=>controller.abort()
  },[selected,viewerScope,viewerId,retry])
  if(!selected||selected.scope!==viewerScope)return null
  const identity=selected.identity
  const placeholder:FriendDockUser={id:identity.id,uid:identity.uid,nickname:identity.name,displayName:identity.name,avatarUrl:identity.avatarUrl||null,bio:null,profile:null,level:0,levelName:'—',isOnline:false,lastActiveAt:null,createdAt:'',relationshipStatus:'NONE'}
  const close=()=>{closePostProfileCard(selected.bookmark);setSelected(null);setFriend(null);setError('')}
  return <FriendProfileCard key={identity.id} friend={friend||placeholder} viewerId={viewerId||''}
    manageHistory={false} loading={Boolean(viewerId&&!friend&&!error)} error={error||null} unavailableMessage={!viewerId?'登录后可查看完整资料。':undefined}
    onRetry={()=>setRetry(value=>value+1)} onClose={close}
    onNavigate={event=>{
      if(!friend||!viewerId){event.preventDefault();return}
      if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||event.button!==0)return
      event.preventDefault()
      const href=`/user/${formatUid(friend.uid)}`
      const method=preparePostProfileNavigation(selected.bookmark,href)
      window.dispatchEvent(new Event('ecfc:post-profile-departure'))
      setSelected(null);setFriend(null);setError('')
      if(method==='replace')router.replace(href)
      else router.push(href)
    }}
    onMessage={friend?()=>{
      const openChat=()=>window.dispatchEvent(new CustomEvent('friend-dock:open',{detail:{action:'chat',friend}}))
      if(closePostProfileCard(selected.bookmark))window.addEventListener('popstate',openChat,{once:true})
      else openChat()
      setSelected(null);setFriend(null);setError('')
    }:undefined}
  />
}
