'use client'
import Link from 'next/link'
import { useEffect,useState } from 'react'
import styles from './angelGiftRanking.module.css'

type Counts={lifetimeDraws:number;periodDraws:number}
export function AngelGiftRankingEntries({campaignId,currentDraws,viewerKey}:{campaignId?:string;currentDraws?:number;viewerKey?:string}){
  const [data,setData]=useState<{key:string;counts:Counts}|null>(null)
  const key=(viewerKey??'')+':'+(campaignId??'')+':'+(currentDraws??'')
  useEffect(()=>{
    if(!viewerKey)return
    const controller=new AbortController()
    const invalidate=()=>{controller.abort();setData(null)}
    window.addEventListener('ecfc:account-view-invalidated',invalidate)
    const query=new URLSearchParams({scope:'summary',...(campaignId?{campaignId}:{})})
    void fetch('/api/angel-gift/ranking?'+query,{cache:'no-store',signal:controller.signal}).then(async response=>{
      const body=await response.json().catch(()=>null)
      if(!controller.signal.aborted&&response.ok&&body?.ok&&Number.isSafeInteger(body.data?.lifetimeDraws)&&Number.isSafeInteger(body.data?.periodDraws))setData({key,counts:body.data})
    }).catch(()=>{})
    return()=>{controller.abort();window.removeEventListener('ecfc:account-view-invalidated',invalidate)}
  },[campaignId,key,viewerKey])
  const counts=data?.key===key?data.counts:null
  const suffix=campaignId?'?campaignId='+encodeURIComponent(campaignId):''
  return <nav className={styles.entries} aria-label="執藥收藏檔案">
    <Link className={styles.entry} href={'/angel-gift/ranking'+suffix}><span className={styles.entryTitle}>執藥風雲榜</span><span className={styles.entrySubtitle}>幸災樂禍 · 黑面</span></Link>
    <Link className={styles.entry} href={'/angel-gift/ranking?scope=archive'}><span className={styles.entryTitle}>我的執藥檔案</span><span className={styles.entrySubtitle}>{counts?`本期${counts.periodDraws}次 · 累計${counts.lifetimeDraws}次`:'查看歷期收藏紀錄'}</span></Link>
  </nav>
}
