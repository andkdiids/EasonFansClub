'use client'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
type Row={id:string;name:string;status:string;totalSlots:number;claimedSlots:number;failedCount:number;remainingBudget:number;totalBudget:number;allowEarlyEnd:boolean}
type RecordRow={id:string;uid:number|null;nickname:string|null;createdAt:string;pointsAmount:number;status:string;reward:unknown;journal:unknown}
const endpoint='/api/admin/redemption-codes/packets'
const outcomes:Record<string,string>={DRAFT:'草稿',ACTIVE:'已发布',SCHEDULED:'待开启',SOLD_OUT:'已抢完',ENDED:'已结束',CANCELLED:'已取消'}
const fields={POINTS:'固定挂号费',RANDOM_POINTS:'随机挂号费',BADGE:'勋章',BADGE_AND_POINTS:'每份都有勋章和挂号费',MIXED_BADGE:'混合红包（随机勋章 + 挂号费）',AVATAR_FRAME:'头像框',SHUN_ITEM:'顺大师道具'}
const items={EXTRA_ATTEMPT:'顺手牵羊',FRIEND_GIFT:'天使的礼物',EXTRA_SUSPECT:'十面埋伏',REVENGE:'最佳损友',TARGET_FRIEND:'任我顺',DOUBLE_AMOUNT:'碌卡',RETRY_CAPTURE:'时光倒流'}
const input='block w-full min-h-10 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-[var(--foreground)]'
const button='min-h-10 rounded-lg border border-[var(--border)] px-3 font-semibold'

export default function PacketAdmin({frames,badges}:{frames:{id:string;name:string}[];badges:{id:string;name:string}[]}){
 const [type,setType]=useState('POINTS'),[cover,setCover]=useState(''),[rows,setRows]=useState<Row[]>([]),[busy,setBusy]=useState(false)
 const [message,setMessage]=useState(''),[records,setRecords]=useState<RecordRow[]>([]),[selected,setSelected]=useState(''),[page,setPage]=useState(0),[count,setCount]=useState(0)
 const refresh=useCallback(async()=>{try{const r=await fetch(endpoint,{cache:'no-store'});const j=await r.json();if(!r.ok)throw Error(j.message||'读取红包失败');setRows(j.packets)}catch(e){setMessage(e instanceof Error?e.message:'读取失败')}},[])
 useEffect(()=>{void refresh()},[refresh])
 async function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy)return
  const form=e.currentTarget,f=new FormData(form)
  const str=(k:string)=>String(f.get(k)||''),num=(k:string)=>Number(f.get(k)),on=(k:string)=>f.has(k)
  const reward={type,points:num('points'),badgeId:str('badgeId'),frameId:str('frameId'),code:str('code'),quantity:num('quantity'),budget:num('budget'),min:num('min'),max:num('max')}
  const eligibleUids=str('uids').split(/[\s,，]+/).filter(Boolean).map(Number)
  setBusy(true);setMessage('')
  try{
   const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    name:str('name'),password:str('password'),description:str('description'),blessing:str('blessing'),theme:str('theme'),coverUrl:cover,
    startsAt:str('start')+':00+08:00',endsAt:str('end')+':00+08:00',totalSlots:num('total'),perUser:num('perUser'),
    publicClaim:on('publicClaim'),showClaims:on('showClaims'),showRemaining:on('showRemaining'),allowEarlyEnd:on('allowEarlyEnd'),publish:on('publish'),eligibleUids,reward,
   })})
   const data=await response.json();if(!response.ok)throw Error(data.message||'保存失败')
   form.reset();setCover('');setType('POINTS');setMessage('红包已保存');await refresh()
  }catch(e){setMessage(e instanceof Error?e.message:'保存失败')}finally{setBusy(false)}
 }
 async function upload(file:File|undefined){
  if(!file||busy)return
  setBusy(true);setMessage('')
  try{const body=new FormData();body.set('file',file);const r=await fetch(endpoint+'/cover',{method:'POST',body});const j=await r.json();if(!r.ok)throw Error(j.message||'上传失败');setCover(j.url)}
  catch(e){setMessage(e instanceof Error?e.message:'上传失败')}finally{setBusy(false)}
 }
 async function change(id:string,action:string){
  if(busy||!window.confirm(action==='PUBLISH'?'确认发布此红包？':'确认停止红包领取？已到账奖励不会撤回。'))return
  setBusy(true)
  try{const r=await fetch(endpoint,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,action})});const j=await r.json();if(!r.ok)throw Error(j.message||'操作失败');setMessage('状态已更新');await refresh()}
  catch(e){setMessage(e instanceof Error?e.message:'操作失败')}finally{setBusy(false)}
 }
 async function details(id:string,next:number){
  try{const r=await fetch(endpoint+'?id='+encodeURIComponent(id)+'&page='+next,{cache:'no-store'});const j=await r.json();if(!r.ok)throw Error(j.message||'读取失败');setSelected(id);setPage(next);setRecords(j.rows);setCount(j.count)}
  catch(e){setMessage(e instanceof Error?e.message:'读取失败')}
 }
 return <section className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
  <h2 className="text-xl font-black">口令红包</h2>
  <form className="grid gap-3 sm:grid-cols-2" onSubmit={save}>
   <label>红包名称<input className={input} name="name" required maxLength={120}/></label>
   <label>红包口令<input className={input} name="password" required maxLength={100} autoComplete="off"/></label>
   <label>开启时间（北京时间）<input className={input} name="start" type="datetime-local" required/></label>
   <label>结束时间（北京时间）<input className={input} name="end" type="datetime-local" required/></label>
   <label>红包总份数<input className={input} name="total" type="number" min={1} max={100000} required/></label>
   <label>每人领取上限<input className={input} name="perUser" type="number" min={1} max={100} required defaultValue={1}/></label>
   <label>红包祝福语<input className={input} name="blessing" maxLength={120} placeholder="例如：新年快乐，好运相随"/></label>
   <label>背景主题<select className={input} name="theme"><option value="VERMILION">朱红</option><option value="WINE">暗红</option><option value="CHAMPAGNE">香槟金</option></select></label>
   <label>封面上传<input className={input} aria-label="封面上传" type="file" accept="image/png,image/jpeg,image/webp,image/avif" onChange={e=>void upload(e.target.files?.[0])}/></label>
   {cover?<p className="self-center">封面已上传 <button className={button} type="button" onClick={()=>setCover('')}>移除</button></p>:null}
   <label className="sm:col-span-2">活动说明<textarea className={input} name="description" maxLength={3000}/></label>
   <label>奖励类型<select className={input} value={type} onChange={e=>setType(e.target.value)}>{Object.entries(fields).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
   {type==='POINTS'||type==='BADGE_AND_POINTS'?<label>每份挂号费<input name="points" className={input} type="number" min={1} required/></label>:null}
   {type==='RANDOM_POINTS'||type==='MIXED_BADGE'?<><label>{type==='MIXED_BADGE'?'普通红包预算':'总预算'}<input name="budget" className={input} type="number" min={1} required/></label><label>每份最低额<input name="min" className={input} type="number" min={1} required/></label><label>每份最高额<input name="max" className={input} type="number" min={1} required/></label></>:null}
   {type==='MIXED_BADGE'?<p className="text-xs text-slate-500">随机一份为勋章奖，其余发随机挂号费。中奖人已拥有同款勋章时改发 74 挂号费；这 74 另行预留。请至少设置两份。</p>:null}
   {type==='BADGE'||type==='BADGE_AND_POINTS'||type==='MIXED_BADGE'?<label>指定勋章<select name="badgeId" className={input} required><option value="">请选择</option>{badges.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>:null}
   {type==='AVATAR_FRAME'?<label>指定头像框<select name="frameId" className={input} required><option value="">请选择</option>{frames.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>:null}
   {type==='SHUN_ITEM'?<><label>道具<select name="code" className={input}>{Object.entries(items).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label><label>数量<input name="quantity" type="number" min={1} max={20} defaultValue={1} required className={input}/></label></>:null}
   <label className="sm:col-span-2">指定领取 UID（逗号或空格分隔）<input className={input} name="uids"/></label>
   <div className="flex flex-wrap gap-4 sm:col-span-2">{[['publicClaim','公开领取',true],['showClaims','显示领取昵称、金额及手气王',false],['showRemaining','显示剩余数量',true],['allowEarlyEnd','允许提前结束',false],['publish','保存并发布',false]].map(([id,label,value])=><label key={String(id)}><input name={String(id)} type="checkbox" defaultChecked={Boolean(value)}/> {label}</label>)}</div>
   <button className={button} disabled={busy} type="submit">{busy?'正在处理…':'保存红包'}</button>
  </form>
  {message?<p role="status">{message}</p>:null}
  <div className="space-y-2">{rows.map(r=><section key={r.id} className="space-y-2 rounded-lg border p-3">
   <p className="font-bold">{r.name} · {outcomes[r.status]||r.status}</p><p>已成功 {r.claimedSlots} / {r.totalSlots} · 发放失败 {r.failedCount} · 剩余 {r.totalSlots-r.claimedSlots} · 已到账 {r.totalBudget-r.remainingBudget} / {r.totalBudget} 挂号费</p>
   <div className="flex flex-wrap gap-2">
    <button type="button" className={button} onClick={()=>void details(r.id,0)}>查看领取明细</button>
    <a className={button+' inline-flex items-center'} href={endpoint+'?export='+encodeURIComponent(r.id)}>导出</a>
    {r.status==='DRAFT'?<button type="button" className={button} onClick={()=>void change(r.id,'PUBLISH')}>发布</button>:null}
    {['ACTIVE','SCHEDULED','SOLD_OUT'].includes(r.status)&&r.allowEarlyEnd?<button type="button" className={button} onClick={()=>void change(r.id,'END')}>提前结束</button>:null}
    {r.claimedSlots===0&&['DRAFT','ACTIVE','SCHEDULED'].includes(r.status)?<button type="button" className={button} onClick={()=>void change(r.id,'CANCEL')}>取消红包</button>:null}
   </div>
  </section>)}</div>
  {selected?<section aria-label="领取明细"><h3 className="font-bold">领取明细 · {count} 份成功</h3>
   <ul className="space-y-2">{records.map(r=><li key={r.id} className="break-all rounded border p-2">UID {r.uid??'—'} · {r.nickname||'—'} · {new Date(r.createdAt).toLocaleString('zh-CN')} · {r.pointsAmount} 挂号费<div>{JSON.stringify(r.reward)}</div><div>流水 {JSON.stringify(r.journal)}</div></li>)}</ul>
   <div className="flex gap-2"><button type="button" className={button} disabled={page===0} onClick={()=>void details(selected,page-1)}>上一页</button><button type="button" className={button} disabled={(page+1)*30>=count} onClick={()=>void details(selected,page+1)}>下一页</button></div>
  </section>:null}
 </section>
}
