'use client'

import { createContext, forwardRef, useContext, type AnchorHTMLAttributes, type AudioHTMLAttributes, type ImgHTMLAttributes, type ReactNode, type VideoHTMLAttributes } from 'react'
import { pinWebAccountMediaURL, type MediaDocumentView } from '@/lib/web-account-media-view'

type Context = Readonly<{ origin:string; documentView:MediaDocumentView }>
const AccountMediaContext=createContext<Context|null>(null)

/** The fixed server-rendered view is also used during hydration; an old tab
 * can never adopt a new account by reading a mutable cookie or local store. */
export function WebAccountMediaProvider({origin,documentView,children}:Context&{children?:ReactNode}){
  return <AccountMediaContext.Provider value={{origin,documentView}}>{children}</AccountMediaContext.Provider>
}
export function useAccountMediaURL<T extends string|null|undefined>(url:T):T {
  const scope=useContext(AccountMediaContext)
  if(!scope||typeof url!=='string')return url
  return pinWebAccountMediaURL(url,scope.origin,scope.documentView) as T
}
export const AccountMediaImage=forwardRef<HTMLImageElement,ImgHTMLAttributes<HTMLImageElement>>(function AccountMediaImage({src,alt,...props},ref){
  const pinned=useAccountMediaURL(typeof src==='string'?src:undefined)
  // eslint-disable-next-line @next/next/no-img-element
  return <img {...props} ref={ref} alt={alt??''} src={typeof src==='string'?pinned:src}/>
})
export const AccountMediaVideo=forwardRef<HTMLVideoElement,VideoHTMLAttributes<HTMLVideoElement>>(function AccountMediaVideo({src,poster,...props},ref){
  const pinned=useAccountMediaURL(typeof src==='string'?src:undefined)
  const cover=useAccountMediaURL(poster)
  return <video {...props} ref={ref} src={typeof src==='string'?pinned:src} poster={cover}/>
})
export const AccountMediaAudio=forwardRef<HTMLAudioElement,AudioHTMLAttributes<HTMLAudioElement>>(function AccountMediaAudio({src,...props},ref){
  const pinned=useAccountMediaURL(typeof src==='string'?src:undefined)
  return <audio {...props} ref={ref} src={typeof src==='string'?pinned:src}/>
})
export const AccountMediaLink=forwardRef<HTMLAnchorElement,AnchorHTMLAttributes<HTMLAnchorElement>>(function AccountMediaLink({href,...props},ref){
  const pinned=useAccountMediaURL(href)
  return <a {...props} ref={ref} href={pinned}/>
})
