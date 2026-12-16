'use client'

import { useEffect, useState } from 'react'
import { formatTime, rewardText, statusLabel, type HistoryItem } from '../redeem/redemption-code-labels'
import styles from '../material-studio.module.css'

export function RedemptionCodeHistory() {
  const [items,setItems]=useState<HistoryItem[]>([])
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState(false)
  const [refresh,setRefresh]=useState(0)
  useEffect(()=>{
    const request=new AbortController()
    setLoading(true)
    setError(false)
    void fetch('/api/redemption-codes/me',{cache:'no-store',signal:request.signal})
      .then(async response=>{
        if(!response.ok)throw new Error('history request failed')
        const data=await response.json() as {records?:HistoryItem[]}
        if(!request.signal.aborted)setItems(data.records??[])
      })
      .catch(()=>{if(!request.signal.aborted)setError(true)})
      .finally(()=>{if(!request.signal.aborted)setLoading(false)})
    return ()=>request.abort()
  },[refresh])
  return <section id="history" className={styles.codeRecords} aria-labelledby="code-record-title">
    <header><h2 id="code-record-title">兑换码记录</h2><button type="button" className={styles.secondary} disabled={loading} onClick={()=>setRefresh(n=>n+1)}>刷新</button></header>
    {error?<p className={styles.state} role="alert">兑换记录暂时未加载。<button type="button" className={styles.secondary} onClick={()=>setRefresh(n=>n+1)}>重试</button></p>:null}
    {loading?<p className={styles.state} role="status">正在加载兑换记录…</p>:null}
    {!loading&&!error&&!items.length?<p className={styles.state}>还没有兑换码记录。</p>:null}
    {items.length?<ul className={styles.codeRecordList}>{items.map(item=><li key={item.id}>
      <div><strong>{item.campaignName}</strong><span className={styles.recordStatus}>{statusLabel(item.status)}</span></div>
      <p>{rewardText(item.reward)} · {formatTime(item.createdAt)}</p>
      <p className="font-mono">{item.code}</p>
    </li>)}</ul>:null}
  </section>
}
