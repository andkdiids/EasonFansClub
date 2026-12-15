'use client'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import styles from './packet.module.css'

type Reward = {type?:string; name?:string; pointsAmount?:number; badgeName?:string; badgeAlreadyOwned?:boolean; frameAlreadyOwned?:boolean; code?:string; quantity?:number; avatarFrame?:{name:string}}
type Receipt = { id:string; reward?:Reward; rewardSnapshot?:Reward; pointsAmount:number; createdAt:string; packet?:{name:string} }
type Packet = { id:string;name:string;description?:string;coverUrl?:string;theme:string;blessing?:string;status:string;startsAt:string;endsAt:string;remaining:number|null;recipients:number;perUser:number;mine:Receipt[];recentClaims:{slot:number;createdAt:string;pointsAmount:number}[] }
const endpoint='/api/redemption-codes/packets'
function newRequestKey(){
 if(typeof crypto.randomUUID==='function')return crypto.randomUUID()
 const bytes=crypto.getRandomValues(new Uint8Array(16))
 bytes[6]=(bytes[6]&15)|64
 bytes[8]=(bytes[8]&63)|128
 const hex=Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('')
 return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-')
}
const states:Record<string,string>={DRAFT:'草稿',SCHEDULED:'待开启',ACTIVE:'进行中',SOLD_OUT:'已抢完',ENDED:'已结束',CANCELLED:'已取消'}
const shun:Record<string,string>={EXTRA_ATTEMPT:'顺手牵羊',FRIEND_GIFT:'天使的礼物',EXTRA_SUSPECT:'十面埋伏',REVENGE:'最佳损友',TARGET_FRIEND:'任我顺',DOUBLE_AMOUNT:'碌卡',RETRY_CAPTURE:'时光倒流'}
function rewardText(r:Receipt) {
 const w=r.reward||r.rewardSnapshot||{}
 return [r.pointsAmount>0?`${r.pointsAmount} 挂号费`:null,w.badgeName?(w.badgeAlreadyOwned?'已拥有：':'')+w.badgeName:null,w.avatarFrame?(w.frameAlreadyOwned?'已拥有：':'')+w.avatarFrame.name:null,w.code?`${shun[w.code]||w.code} ×${w.quantity}`:null].filter(Boolean).join(' · ') || '领取成功'
}
const fmt=(v:string)=>new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Shanghai'}).format(new Date(v))

export default function PacketClient(){
 const [password,setPassword]=useState('')
 const [packet,setPacket]=useState<Packet|null>(null)
 const [history,setHistory]=useState<Receipt[]>([])
 const [receipt,setReceipt]=useState<Receipt|null>(null)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const pending=useRef(false)
 const unsentKeys=useRef(new Map<string,string>())
 async function loadHistory(){try{const r=await fetch(endpoint,{cache:'no-store'});if(r.ok)setHistory((await r.json()).records||[])}catch{}}
 useEffect(()=>{void loadHistory()},[])
 async function send(action:'LOOKUP'|'CLAIM'){
  if(pending.current)return
  const requestKeyCache=packet?'redemption:packet:'+packet.id:null
  let requestKey:string|undefined
  if(action==='CLAIM'&&requestKeyCache){
   requestKey=unsentKeys.current.get(requestKeyCache)
   if(!requestKey)try{requestKey=sessionStorage.getItem(requestKeyCache)||undefined}catch{}
   requestKey??=newRequestKey()
   unsentKeys.current.set(requestKeyCache,requestKey)
   try{sessionStorage.setItem(requestKeyCache,requestKey)}catch{}
  }
  pending.current=true;setBusy(true);setError('')
  try{
   const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,password,requestKey})})
   const data=await r.json()
   if(!r.ok)throw Error(data.message||'红包暂不可用')
   if(action==='LOOKUP'){setPacket(data);setReceipt(null)}
   else{
    if(requestKeyCache){unsentKeys.current.delete(requestKeyCache);try{sessionStorage.removeItem(requestKeyCache)}catch{}}
    setReceipt(data)
    setPacket(prev=>prev?{...prev,remaining:data.remaining??prev.remaining,recipients:data.recipients??prev.recipients,mine:[data,...prev.mine.filter(item=>item.id!==data.id)]}:null)
    void loadHistory()
   }
  }catch(e){setError(e instanceof Error?e.message:'网络连接异常，可以重试。')}
  finally{pending.current=false;setBusy(false)}
 }
 const canClaim=packet?.status==='ACTIVE'&&packet.mine.length<packet.perUser
 return <main className={styles.screen}>
  <div>私家E院 · 新年限定</div><h1 className="my-2 text-3xl font-black">口令红包</h1>
  <Link href="/material-redemptions/redeem" className="underline">返回普通兑换码</Link>
  {!packet?<form className={styles.form} onSubmit={e=>{e.preventDefault();void send('LOOKUP')}}>
   <label htmlFor="packet-password">红包口令</label>
   <input id="packet-password" value={password} maxLength={100} required onChange={e=>setPassword(e.target.value)} autoComplete="off" />
   <button className={styles.button} disabled={busy}> {busy?'正在核验…':'开启红包'}</button>
  </form>:<>
   <section className={styles.envelope} data-theme={packet.theme} data-phase={receipt?'RECEIVED':busy?'OPEN':'SEALED'} aria-label="口令红包">
    <div className={styles.flap} aria-hidden="true"/><div className={styles.spark} aria-hidden="true"/>
    {packet.coverUrl?(
      // Already resized and converted to WebP by the dedicated upload endpoint.
      // eslint-disable-next-line @next/next/no-img-element
      <img className={styles.cover} src={packet.coverUrl} width={96} height={96} alt="" referrerPolicy="no-referrer" />
    ):null}
    <h2 className="text-xl font-bold">{packet.name}</h2>
    <p>{packet.blessing||'新年快乐，好运相随'}</p>
    {receipt?<div role="status"><div>领取成功</div><div className={styles.result}>{rewardText(receipt)}</div></div>:<div>{states[packet.status]||packet.status}</div>}
    {receipt?<button className={styles.button} onClick={()=>{setReceipt(null);setPacket(null);setPassword('')}}>收下红包</button>:canClaim?<button className={styles.button} onClick={()=>void send('CLAIM')} disabled={busy}>{busy?'正在领取…':'拆开红包'}</button>:packet.mine[0]?<p>已领取：{rewardText(packet.mine[0])}</p>:null}
   </section>
   <p className={styles.line}>{fmt(packet.startsAt)} 至 {fmt(packet.endsAt)} · 北京时间</p>
   <p className={styles.line}>已领取 {packet.recipients} 人{packet.remaining===null?'':` · 剩余 ${packet.remaining} 份`}</p>
   {packet.recentClaims?.length?<details className={styles.line}><summary>最近领取记录</summary><ul>{packet.recentClaims.map(r=><li key={r.slot}>{fmt(r.createdAt)} · {r.pointsAmount>0?`${r.pointsAmount} 挂号费`:'已领取奖品'}</li>)}</ul></details>:null}
   {packet.description?<p className={styles.line}>{packet.description}</p>:null}
   {!receipt?<button className="my-3 underline" onClick={()=>{setPacket(null);setPassword('');setError('')}}>换一个口令</button>:null}
  </>}
  {error?<p role="alert" className="text-red-600">{error}</p>:null}
  <section id="history" className="mt-6 border-t pt-4"><h2 className="font-bold">我的红包记录</h2>
   {history.length?<ul className="mt-3 space-y-2">{history.map(r=><li key={r.id}>{r.packet?.name} · {rewardText(r)}<p className={styles.line}>{fmt(r.createdAt)}</p></li>)}</ul>:<p className={styles.line}>暂无领取记录</p>}
  </section>
 </main>
}
