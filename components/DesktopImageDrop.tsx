'use client'

import { useEffect, useState, type DragEvent as ReactDragEvent } from 'react'
import { DESKTOP_IMAGE_DROP_QUERY, hasExternalFileDrag, readDroppedFiles } from '@/lib/desktop-image-drop'
import styles from './DesktopImageDrop.module.css'

let subscriptions=0
const desktop=()=>typeof window!=='undefined' && window.matchMedia(DESKTOP_IMAGE_DROP_QUERY).matches

function protectDocument(event:DragEvent){
  if(!desktop()||!hasExternalFileDrag(event.dataTransfer))return
  // A file dropped outside any uploader must not replace the current page.
  event.preventDefault()
}

export function useDesktopImageDrop({enabled=true,disabled,maxFiles,onFiles,onError}:Readonly<{
  enabled?:boolean; disabled:()=>boolean; maxFiles:number; onFiles:(files:File[])=>void; onError:(message:string)=>void
}>){
  const [active,setActive]=useState(false)
  useEffect(()=>{
    if(!enabled)return
    if(subscriptions++===0){
      document.addEventListener('dragover',protectDocument,true)
      document.addEventListener('drop',protectDocument,true)
    }
    const clear=()=>setActive(false)
    window.addEventListener('dragend',clear)
    window.addEventListener('drop',clear,true)
    return ()=>{
      window.removeEventListener('dragend',clear)
      window.removeEventListener('drop',clear,true)
      if(--subscriptions===0){
        document.removeEventListener('dragover',protectDocument,true)
        document.removeEventListener('drop',protectDocument,true)
      }
    }
  },[enabled])
  function ownsFile(event:ReactDragEvent<HTMLElement>){
    return enabled && desktop() && event.target instanceof Node && event.currentTarget.contains(event.target) && hasExternalFileDrag(event.dataTransfer)
  }
  function over(event:ReactDragEvent<HTMLElement>){
    if(!ownsFile(event))return
    event.preventDefault()
    event.stopPropagation()
    const writable=!disabled()
    event.dataTransfer.dropEffect=writable?'copy':'none'
    setActive(writable)
  }
  function leave(event:ReactDragEvent<HTMLElement>){
    if(!ownsFile(event))return
    if(!(event.relatedTarget instanceof Node)||!event.currentTarget.contains(event.relatedTarget))setActive(false)
  }
  function drop(event:ReactDragEvent<HTMLElement>){
    if(!ownsFile(event))return
    event.preventDefault()
    event.stopPropagation()
    setActive(false)
    if(disabled())return
    const result=readDroppedFiles(event.dataTransfer,maxFiles)
    if(result.error!==undefined)onError(result.error)
    else onFiles(result.files)
  }
  return {
    active,
    props:enabled?{
      'data-image-drop-zone':true,
      'data-image-drop-active':active||undefined,
      onDragEnterCapture:over,onDragOverCapture:over,onDragLeaveCapture:leave,onDropCapture:drop,
    }:{},
    className:enabled?styles.zone:'',
  }
}

export function DesktopImageDropHint({active}:Readonly<{active:boolean}>){
  return <p className={styles.hint} data-image-drop-hint>{active?'松开鼠标，添加图片':'也可以将本地图片直接拖入这里，支持一次选择多张。'}</p>
}
