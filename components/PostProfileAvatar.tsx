'use client'

import type { ReactNode } from 'react'
import { showPostProfileCard,validPostProfileIdentity,type PostProfileIdentity } from '@/lib/post-profile-card'

export function PostProfileAvatar({identity,className='',children}:Readonly<{identity?:PostProfileIdentity;className?:string;children:ReactNode}>){
  if(!validPostProfileIdentity(identity))return <span className={className}>{children}</span>
  return <button type="button" className={className+' ecfc-post-profile-avatar-trigger'} aria-label={`查看 ${identity.name} 的资料卡`} onClick={event=>{event.stopPropagation();showPostProfileCard(identity,event.currentTarget)}}>{children}</button>
}
