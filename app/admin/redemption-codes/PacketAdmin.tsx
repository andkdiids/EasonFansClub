'use client'
import ui from "./PacketAdmin.module.css"
import { useRef, useCallback, useEffect, useState, type FormEvent } from 'react'
type Row={id:string;name:string;blessing:string|null;description:string|null;theme:string;status:string;totalSlots:number;claimedSlots:number;failedCount:number;remainingBudget:number;totalBudget:number;allowEarlyEnd:boolean}
type RecordRow={id:string;uid:number|null;nickname:string|null;createdAt:string;pointsAmount:number;status:string;reward:unknown;journal:unknown}
const endpoint='/api/admin/redemption-codes/packets'
const outcomes:Record<string,string>={DRAFT:'草稿',ACTIVE:'已发布',SCHEDULED:'待开启',SOLD_OUT:'已抢完',ENDED:'已结束',CANCELLED:'已取消'}
const fields={POINTS:'固定挂号费',RANDOM_POINTS:'随机挂号费',BADGE:'勋章',BADGE_AND_POINTS:'每份都有勋章和挂号费',MIXED_BADGE:'混合红包（随机勋章 + 挂号费）',AVATAR_FRAME:'头像框',SHUN_ITEM:'顺大师道具'}
const items={EXTRA_ATTEMPT:'顺手牵羊',FRIEND_GIFT:'天使的礼物',EXTRA_SUSPECT:'十面埋伏',REVENGE:'最佳损友',TARGET_FRIEND:'任我顺',DOUBLE_AMOUNT:'碌卡',RETRY_CAPTURE:'时光倒流'}
function recordReward(row: RecordRow) {
 const raw = row.reward && typeof row.reward === 'object' ? row.reward as Record<string, unknown> : {}
 const frame = raw.avatarFrame && typeof raw.avatarFrame === 'object' ? raw.avatarFrame as Record<string, unknown> : {}
 const item = typeof raw.code === 'string' ? items[raw.code as keyof typeof items] : undefined
 return [
  row.pointsAmount > 0 ? row.pointsAmount + ' 挂号费' : null,
  typeof raw.badgeName === 'string' ? raw.badgeName + (raw.badgeConverted === true ? '（已折算）' : raw.badgeAlreadyOwned === true ? '（已拥有）' : '') : null,
  typeof frame.name === 'string' ? frame.name + (raw.frameAlreadyOwned === true ? '（已拥有）' : '') : null,
  item && typeof raw.quantity === 'number' ? item + ' × ' + raw.quantity : null,
 ].filter(Boolean).join(' · ') || '已领取奖品'
}
const input='block w-full min-h-10 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-[var(--foreground)]'
const button='min-h-10 rounded-lg border border-[var(--border)] px-3 font-semibold'

export default function PacketAdmin({frames,badges}:{frames:{id:string;name:string}[];badges:{id:string;name:string}[]}){
 const [type,setType]=useState('POINTS'),[cover,setCover]=useState(''),[rows,setRows]=useState<Row[]>([]),[busy,setBusy]=useState(false)
 const [creating,setCreating]=useState<boolean|null>(null)
 const latest=useRef(0)
 const [editing,setEditing]=useState<string|null>(null)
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
    expiryMode:'UNTIL_SOLD_OUT',totalSlots:num('total'),perUser:num('perUser'),
    publicClaim:on('publicClaim'),showClaims:on('showClaims'),showRemaining:on('showRemaining'),allowEarlyEnd:on('allowEarlyEnd'),publish:on('publish'),eligibleUids,reward,
   })})
   const data=await response.json();if(!response.ok)throw Error(data.message||'保存失败')
   setCreating(false);form.reset();setCover('');setType('POINTS');setMessage('红包已保存');await refresh()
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
 async function saveAppearance(event:FormEvent<HTMLFormElement>, id:string){
  event.preventDefault(); if(busy) return
  const form=new FormData(event.currentTarget)
  const presentation=Object.fromEntries(['name','blessing','description','theme'].map(key=>[key,String(form.get(key)||'')]))
  setBusy(true)
  try {
   const r=await fetch(endpoint,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,action:'EDIT_PRESENTATION',presentation})})
   const j=await r.json()
   if(!r.ok)throw Error(j.message||'保存失败')
   setEditing(null);setMessage('红包已更新');await refresh()
  } catch(e){setMessage(e instanceof Error?e.message:'保存失败')}finally{setBusy(false)}
 }
 async function details(id:string,next:number){
  const request=++latest.current
  try{const r=await fetch(endpoint+'?id='+encodeURIComponent(id)+'&page='+next,{cache:'no-store'});const j=await r.json();if(!r.ok)throw Error(j.message||'读取失败');if(request!==latest.current)return;setSelected(id);setPage(next);setRecords(j.rows);setCount(j.count)}
  catch(e){if(request===latest.current)setMessage(e instanceof Error?e.message:'读取失败')}
 }
 const showCreate=creating??!rows.length
 return <section className={ui.root}>
  <header className={ui.head}>
   <h2>口令红包</h2>
   <button type="button" className={ui.primary} aria-expanded={showCreate} onClick={()=>setCreating(!showCreate)}>{showCreate?'收起表单':'＋ 新建红包'}</button>
  </header>
  {message?<p role="status" className={ui.operationNote}>{message}</p>:null}
  <form hidden={!showCreate} className={ui.create} onFocus={()=>setCreating(true)} onSubmit={save}>
   <fieldset><legend>红包信息</legend>
   <div className={ui.grid}>
   <label>红包名称<input className={input} name="name" required maxLength={120}/></label>
   <label>红包口令<input className={input} name="password" required maxLength={100} autoComplete="off"/></label>
   <p className="text-sm opacity-70">发布后即可用口令领取，领完即止。</p>
   <label>红包祝福语<input className={input} name="blessing" maxLength={120} placeholder="例如：新年快乐，好运相随"/></label>
   <label>背景主题<select className={input} name="theme"><option value="VERMILION">朱红</option><option value="WINE">暗红</option><option value="CHAMPAGNE">香槟金</option></select></label>
   <label>封面上传<input className={input} aria-label="封面上传" type="file" accept="image/png,image/jpeg,image/webp,image/avif" onChange={e=>void upload(e.target.files?.[0])}/></label>
   {cover?<p className="self-center">封面已上传 <button className={button} type="button" onClick={()=>setCover('')}>移除</button></p>:null}
   <label className={ui.full}>活动说明<textarea className={input} name="description" maxLength={3000}/></label>
   </div></fieldset>
   <fieldset><legend>奖励与份数</legend>
   <div className={ui.grid}>
   <label>红包总份数<input className={input} name="total" type="number" min={1} max={100000} required/></label>
   <label>每人领取上限<input className={input} name="perUser" type="number" min={1} max={100} required defaultValue={1}/></label>
   <label>奖励类型<select className={input} value={type} onChange={e=>setType(e.target.value)}>{Object.entries(fields).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
   {type==='POINTS'||type==='BADGE_AND_POINTS'?<label>每份挂号费<input name="points" className={input} type="number" min={1} required/></label>:null}
   {type==='RANDOM_POINTS'||type==='MIXED_BADGE'?<><label>{type==='MIXED_BADGE'?'普通红包预算':'总预算'}<input name="budget" className={input} type="number" min={1} required/></label><label>每份最低额<input name="min" className={input} type="number" min={1} required/></label><label>每份最高额<input name="max" className={input} type="number" min={1} required/></label></>:null}
   {type==='MIXED_BADGE'?<p className="text-xs text-slate-500">随机一份为勋章奖，其余发随机挂号费。中奖人已拥有同款勋章时改发 74 挂号费；这 74 另行预留。请至少设置两份。</p>:null}
   {type==='BADGE'||type==='BADGE_AND_POINTS'||type==='MIXED_BADGE'?<label>指定勋章<select name="badgeId" className={input} required><option value="">请选择</option>{badges.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>:null}
   {type==='AVATAR_FRAME'?<label>指定头像框<select name="frameId" className={input} required><option value="">请选择</option>{frames.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>:null}
   {type==='SHUN_ITEM'?<><label>道具<select name="code" className={input}>{Object.entries(items).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label><label>数量<input name="quantity" type="number" min={1} max={20} defaultValue={1} required className={input}/></label></>:null}
   </div></fieldset>
   <fieldset><legend>领取与发布</legend>
   <div className={ui.grid}>
   <label className={ui.full}>指定领取 UID（逗号或空格分隔）<input className={input} name="uids"/></label>
   <div className={ui.options}>{[['publicClaim','公开领取',true],['showClaims','显示领取昵称、金额及手气王',false],['showRemaining','显示剩余数量',true],['allowEarlyEnd','允许提前结束',false],['publish','保存并发布',false]].map(([id,label,value])=><label key={String(id)}><input name={String(id)} type="checkbox" defaultChecked={Boolean(value)}/> {label}</label>)}</div>
   </div></fieldset>
   <button className={ui.primary} disabled={busy} type="submit">{busy?'正在处理…':'保存红包'}</button>
  </form>
  {rows.length>0?<h3 className={ui.subheading}>红包管理 <small>{rows.length}</small></h3>:null}
  <div className={ui.list}>{rows.map(r=><section key={r.id} className={ui.packet}>
   <div className={ui.head}>
    <h4>{r.name}</h4>
    <span className={ui.status} data-active={r.status==='ACTIVE'}>{outcomes[r.status]||r.status}</span>
   </div>
   <dl className={ui.metrics}>
    <div><dt>已成功</dt><dd>{r.claimedSlots} / {r.totalSlots}</dd></div>
    <div><dt>剩余</dt><dd>{r.totalSlots-r.claimedSlots}</dd></div>
    <div><dt>发放失败</dt><dd data-warning={r.failedCount>0}>{r.failedCount}</dd></div>
    <div><dt>已到账 · 挂号费</dt><dd>{r.totalBudget-r.remainingBudget} / {r.totalBudget}</dd></div>
   </dl>
   <progress aria-label="领取进度" value={r.claimedSlots} max={r.totalSlots}/>
   <div className={ui.packetActions}>
    <button type="button" className={ui.edit} aria-expanded={editing===r.id} onClick={()=>setEditing(editing===r.id?null:r.id)}><svg width="15" height="15" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M3 21l5-1L21 7l-4-4L4 16zM14 6l4 4"/></svg>编辑红包</button>
    <button type="button" className={button} aria-expanded={selected===r.id} onClick={()=>{if(selected===r.id){latest.current++;setSelected("")}else void details(r.id,0)}}>查看领取明细</button>
    <a className={button+' inline-flex items-center'} href={endpoint+'?export='+encodeURIComponent(r.id)}>导出</a>
    {r.status==='DRAFT'?<button type="button" className={button} disabled={busy} onClick={()=>void change(r.id,'PUBLISH')}>发布</button>:null}
    {['ACTIVE','SCHEDULED','SOLD_OUT'].includes(r.status)&&r.allowEarlyEnd?<button type="button" className={button} disabled={busy} onClick={()=>void change(r.id,'END')}>提前结束</button>:null}
    {r.claimedSlots===0&&['DRAFT','ACTIVE','SCHEDULED'].includes(r.status)?<button type="button" className={button} disabled={busy} onClick={()=>void change(r.id,'CANCEL')}>取消红包</button>:null}
   </div>
   {editing===r.id?<form aria-label="编辑红包" className={ui.grid} onSubmit={event=>void saveAppearance(event,r.id)}>
    <label>红包名称<input className={input} name="name" required maxLength={120} defaultValue={r.name}/></label>
    <label>祝福语<input className={input} name="blessing" maxLength={120} defaultValue={r.blessing??''}/></label>
    <label>背景主题<select className={input} name="theme" defaultValue={r.theme}><option value="VERMILION">朱红</option><option value="WINE">暗红</option><option value="CHAMPAGNE">香槟金</option></select></label>
    <label>活动说明<textarea className={input} name="description" maxLength={3000} defaultValue={r.description??''}/></label>
    <p className="text-sm opacity-70 sm:col-span-2">此处只修改展示，不影响口令、份数、奖励和领取记录。</p>
    <div className="flex gap-2"><button className={ui.primary} type="submit" disabled={busy}>保存修改</button><button className={button} type="button" onClick={()=>setEditing(null)}>取消</button></div>
   </form>:null}
  {selected===r.id?<section className={ui.records} aria-label="领取明细"><h3 className="font-bold">领取明细 · {count} 份成功</h3>
   <ul className="space-y-2">{records.map(r=><li key={r.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 border-b border-[var(--border)] px-2 py-2.5"><b className="truncate">{r.nickname || '—'}</b><strong className="max-w-[12em] text-right text-sm">{recordReward(r)}</strong><span className="text-xs opacity-70">UID {r.uid ?? '—'}</span><time className="text-right text-xs opacity-70" dateTime={r.createdAt}>{new Date(r.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}</time></li>)}</ul>
   <div className={ui.head}><button type="button" className={button} disabled={page===0} onClick={()=>void details(selected,page-1)}>上一页</button><span>{page+1} / {Math.max(1,Math.ceil(count/30))}</span><button type="button" className={button} disabled={(page+1)*30>=count} onClick={()=>void details(selected,page+1)}>下一页</button></div>
  </section>:null}
  </section>)}</div>
 </section>
}
