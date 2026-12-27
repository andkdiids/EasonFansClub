'use client'
import { useEffect,useState } from 'react'

type Period={id:string;title:string;startsAt:string|null;endsAt:string|null;status:string}
type Badge={badgeId:string;name:string;awards:number;owners:number;newBadges:number;duplicates:number;remaining:number|null;target:boolean}
type Stats={periods:Period[];reconciled:boolean;draws:number;participants:number;averageDraws:number;cost:number;free:number;periodParticipants:number;complete:number;incomplete:number;unknown:number;completionRate:number|null;singles:number;fives:number;tens:number;operations:number;extra:number;minComplete:number|null;maxComplete:number|null;averageComplete:number|null;medianComplete:number|null;badgeStats:Badge[];exhaustedTargetWarning:boolean;comparison:{campaignId:string;participants:number;draws:number;cost:number}[]}
type Kind='ALL'|'FORTUNE'|'BLACK'
type Row={campaignId:string;title:string;uid:number;nickname:string;actualDraws:number;cost:number;completionOrdinal:number|null;collected:number;evidence:string;rank:number|null;score:number|null}
type HistoryRow={rank:number;points:number;participated:number;listed:number;bestRank:number|null;validDraws?:number;historicalActualPeriods?:number;user:{uid:number|null;nickname:string}}
type List={rows:Row[];page:number;pageSize:number;total:number}
type History={rows:HistoryRow[];page:number;pageSize:number;total:number;reference?:boolean}
type Policy={version:number;pointBands:{through:number;points:number}[]}
const endpoint='/api/admin/angel-gift/ranking'
const panel='rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900'
const button='rounded border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-slate-100 disabled:opacity-40 dark:border-slate-600 dark:hover:bg-slate-800'
const input='min-w-0 rounded border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-600'
const metric=(n:number|null|undefined)=>n===null||n===undefined?'—':n.toLocaleString('zh-HK',{maximumFractionDigits:2})
const percentage=(a:number,b:number)=>b?metric(a/b*100)+'%':'—'
const span=(v:string|null)=>v?new Intl.DateTimeFormat('zh-HK',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(v)):'—'

async function get<T>(url:string,signal?:AbortSignal):Promise<T>{
 const r=await fetch(url,{cache:'no-store',signal}),body=await r.json()
 if(!r.ok||!body.ok)throw Error(body.message??'讀取失敗，請稍後重試')
 return body.data as T
}
function Table({heads,rows}:{heads:string[];rows:(string|number)[][]}){
 return <div className="overflow-x-auto"><table className="w-full min-w-max text-left text-sm"><thead className="text-xs text-slate-500"><tr>{heads.map(h=><th scope="col" key={h} className="whitespace-nowrap border-b border-slate-200 px-3 py-2 dark:border-slate-700">{h}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i} className="border-b border-slate-100 last:border-0 dark:border-slate-800">{r.map((v,j)=><td key={j} className="px-3 py-2 whitespace-nowrap">{v}</td>)}</tr>)}</tbody></table>{rows.length===0?<p className="p-3 text-sm text-slate-500">暫無紀錄</p>:null}</div>
}
export function RankingAdminClient(){
 const [stats,setStats]=useState<Stats|null>(null),[campaignId,setCampaignId]=useState(''),[periods,setPeriods]=useState<Period[]>([]),[kind,setKind]=useState<Kind>('ALL'),[mode,setMode]=useState<'participants'|'history'>('participants'),[search,setSearch]=useState(''),[query,setQuery]=useState(''),[page,setPage]=useState(1)
 const [list,setList]=useState<List|null>(null),[history,setHistory]=useState<History|null>(null),[policy,setPolicy]=useState<Policy|null>(null),[error,setError]=useState(''),[policyMessage,setPolicyMessage]=useState(''),[saving,setSaving]=useState(false),[refresh,setRefresh]=useState(0)
 useEffect(()=>{
  const abort=new AbortController();setStats(null);setError('')
  const invalidate=()=>{abort.abort();setStats(null);setPeriods([]);setError('帳號已切換，請重新開啟本頁')}
  window.addEventListener('ecfc:account-view-invalidated',invalidate)
  const params=new URLSearchParams({view:'stats'});if(campaignId)params.set('campaignId',campaignId)
  void get<Stats>(endpoint+'?'+params,abort.signal).then(x=>{if(!abort.signal.aborted){setStats(x);setPeriods(x.periods)}}).catch(e=>{if(!abort.signal.aborted)setError(e.message)})
  return ()=>{abort.abort();window.removeEventListener('ecfc:account-view-invalidated',invalidate)}
 },[campaignId,refresh])
 useEffect(()=>{
  const abort=new AbortController();setList(null);setHistory(null)
  const invalidate=()=>{abort.abort();setList(null);setHistory(null)}
  window.addEventListener('ecfc:account-view-invalidated',invalidate)
  if(mode==='participants'&&kind!=='ALL'&&!campaignId)return ()=>{abort.abort();window.removeEventListener('ecfc:account-view-invalidated',invalidate)}
  const params=new URLSearchParams({view:mode,kind,page:String(page),search:query});if(campaignId)params.set('campaignId',campaignId)
  const request=mode==='history'?get<History>(endpoint+'?'+params,abort.signal).then(x=>{if(!abort.signal.aborted)setHistory(x)}):get<List>(endpoint+'?'+params,abort.signal).then(x=>{if(!abort.signal.aborted)setList(x)})
  void request.catch(e=>{if(!abort.signal.aborted)setError(e.message)})
  return ()=>{abort.abort();window.removeEventListener('ecfc:account-view-invalidated',invalidate)}
 },[mode,kind,campaignId,page,query,refresh])
 useEffect(()=>{
  const abort=new AbortController(),invalidate=()=>{abort.abort();setPolicy(null)}
  window.addEventListener('ecfc:account-view-invalidated',invalidate)
  void get<Policy>(endpoint+'/policy',abort.signal).then(x=>{if(!abort.signal.aborted)setPolicy(x)}).catch(e=>{if(!abort.signal.aborted)setPolicyMessage(e.message)})
  return ()=>{abort.abort();window.removeEventListener('ecfc:account-view-invalidated',invalidate)}
 },[refresh])
 const exportParams=new URLSearchParams({view:'export',kind,search:query});if(campaignId)exportParams.set('campaignId',campaignId)
 async function savePolicy(){
  if(!policy||saving||!window.confirm('確認建立新的未開始期數積分規則？本期與歷史結算不受影響。'))return
  setSaving(true);setPolicyMessage('')
  try{const r=await fetch(endpoint+'/policy',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({expectedVersion:policy.version,pointBands:policy.pointBands})}),body=await r.json()
   if(!r.ok||!body.ok)throw Error(body.message??'規則校驗或保存失敗');setPolicy(body.data);setPolicyMessage('新版本已保存，僅適用尚未開始的期數。')
  }catch(e){setPolicyMessage(e instanceof Error?e.message:'保存失敗')}finally{setSaving(false)}
 }
 const current=mode==='history'?history:list,pages=current?Math.max(1,Math.ceil(current.total/current.pageSize)):1
 return <div className="space-y-4">
 <section className={panel}><div className="flex flex-wrap items-center justify-between gap-3"><label className="flex flex-wrap items-center gap-2 text-sm font-bold">統計範圍<select className={input} value={campaignId} onChange={e=>{setCampaignId(e.target.value);setPage(1)}}><option value="">歷史累計</option>{periods.map(p=><option key={p.id} value={p.id}>{p.title}（{span(p.startsAt)}）</option>)}</select></label><button className={button} onClick={()=>setRefresh(x=>x+1)}>刷新數據</button></div>
 {error?<p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>:null}
 {!stats?<p className="mt-4 text-sm text-slate-500">讀取真實流水中…</p>:<>
 {!stats.reconciled||stats.unknown>0?<p role="status" className="my-3 rounded bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">歷史資料不完整或正在對帳。實際執藥及掛號費來自原始流水，無法核驗首次集齊時按實際次數統計；未知收藏目標不冒充已集齊。未知期次：{metric(stats.unknown)}</p>:null}
 {stats.exhaustedTargetWarning?<p className="my-3 text-sm font-semibold text-red-700 dark:text-red-300">部分限量收藏已耗盡，仍可能有院友無法集齊；不降低集齊標準。</p>:null}
 <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">{[
 ['總執藥次數',stats.draws],['總參與人數（去重）',stats.participants],['人均執藥',stats.averageDraws],['消耗掛號費',stats.cost],['免費執藥',stats.free],['已集齊（人次）',stats.complete],['未集齊（人次）',stats.incomplete],['集齊率（已核驗）',stats.completionRate===null?'—':metric(stats.completionRate*100)+'%'],['資料不完整（人次）',stats.unknown],['集齊後額外執藥',stats.extra],['最少集齊',stats.minComplete],['最多集齊',stats.maxComplete],['平均集齊（確證首次次數）',stats.averageComplete],['集齊中位數（確證首次次數）',stats.medianComplete]
 ].map(([label,v])=><div key={label} className="rounded border border-slate-200 p-3 dark:border-slate-700"><dt className="text-xs text-slate-500">{label}</dt><dd className="mt-1 text-xl font-bold tabular-nums">{typeof v==='string'?v:metric(v as number|null)}</dd></div>)}</dl>
 <h2 className="mt-5 mb-2 text-base font-semibold">單抽及連抽操作</h2><Table heads={['方式','操作次數','佔已統計操作比例']} rows={[[ '單抽',metric(stats.singles),percentage(stats.singles,stats.operations)],['五連抽',metric(stats.fives),percentage(stats.fives,stats.operations)],['十連抽',metric(stats.tens),percentage(stats.tens,stats.operations)]]}/></>}
 </section>
 {stats?<><section className={panel}><h2 className="mb-3 font-bold">勳章產出及限量庫存</h2><Table heads={['勳章','產出次數','獲得人數','首次發放','重複','剩餘限量']} rows={stats.badgeStats.map(b=>[b.name,metric(b.awards),metric(b.owners),metric(b.newBadges),metric(b.duplicates),b.remaining===null?'不限量':metric(b.remaining)])}/></section><section className={panel}><h2 className="mb-3 font-bold">歷期對比</h2><Table heads={['期數','實際執藥','參與人數','掛號費消耗']} rows={stats.comparison.map(x=>[periods.find(p=>p.id===x.campaignId)?.title??'歷史期數',metric(x.draws),metric(x.participants),metric(x.cost)])}/></section></>:null}
 <section className={panel}><h2 className="mb-3 font-bold">執藥記錄及榜單</h2><div className="flex flex-wrap gap-2"><select aria-label="查詢模式" className={input} value={mode} onChange={e=>{setMode(e.target.value as typeof mode);setPage(1);setQuery('');setSearch('');if(e.target.value==='history'&&kind==='ALL')setKind('FORTUNE')}}><option value="participants">單期／歷期執藥記錄</option><option value="history">歷史總榜積分</option></select><select aria-label="榜單類型" className={input} value={kind} onChange={e=>{setKind(e.target.value as Kind);setPage(1)}}>{mode==='participants'?<option value="ALL">全部參與記錄</option>:null}<option value="FORTUNE">幸災樂禍</option><option value="BLACK">黑面</option></select>
 {mode==='participants'?<form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();setQuery(search.trim());setPage(1)}}><input aria-label="查詢 UID 或暱稱" className={input} placeholder="UID ／ 暱稱" value={search} maxLength={64} onChange={e=>setSearch(e.target.value)}/><button className={button}>查詢</button><a className={button} href={endpoint+'?'+exportParams}>匯出 CSV</a></form>:null}</div>
 {mode==='participants'&&kind!=='ALL'&&!campaignId?<p className="mt-3 text-sm text-slate-500">請先選擇具體期數。</p>:null}
 <div className="mt-3">{mode==='history'&&history?<Table heads={[history.reference?'參考名次':'名次','UID','暱稱','積分','有效執藥次數','參與期數','上榜期數','最高單期名次']} rows={history.rows.map(r=>[r.rank,r.user.uid??'—',r.user.nickname,history.reference?'參考（不計積分）':metric(r.points),metric(r.validDraws)+(r.historicalActualPeriods?'（含歷史統計）':''),metric(r.participated),metric(r.listed),metric(r.bestRank)])}/>:list?<Table heads={['期數','UID','暱稱','執藥','消耗','首次集齊','已收藏','榜單名次','榜單成績','證據']} rows={list.rows.map(r=>[r.title,r.uid,r.nickname,metric(r.actualDraws),metric(r.cost),r.completionOrdinal===null?'—':metric(r.completionOrdinal),metric(r.collected),metric(r.rank),metric(r.score),r.evidence==='VERIFIED'?'已核驗':r.score!==null?'歷史實際次數':'歷史資料不完整'])}/>:null}</div>
 {current?<div className="mt-3 flex items-center justify-between text-sm"><span>共 {metric(current.total)} 條 · {page}/{pages}</span><div className="flex gap-2"><button className={button} disabled={page===1} onClick={()=>setPage(x=>x-1)}>上一頁</button><button className={button} disabled={page>=pages} onClick={()=>setPage(x=>x+1)}>下一頁</button></div></div>:null}</section>
 <section className={panel}><h2 className="font-bold">後續期數積分規則</h2><p className="mt-1 text-sm text-slate-500">新版本不修改已開始的期數、歷史積分、資產或中獎概率。</p>{policy?<div className="mt-3 space-y-2"><p className="text-sm">版本 {policy.version}</p>{policy.pointBands.map((band,i)=><div className="flex flex-wrap items-center gap-2" key={i}><label className="text-sm">名次截止 <input aria-label={'名次截止 '+(i+1)} className={input+' w-24'} type="number" min={1} value={band.through} onChange={e=>setPolicy(p=>p?{...p,pointBands:p.pointBands.map((b,j)=>j===i?{...b,through:Number(e.target.value)}:b)}:p)}/></label><label className="text-sm">積分 <input aria-label={'積分 '+(i+1)} className={input+' w-24'} type="number" min={0} value={band.points} onChange={e=>setPolicy(p=>p?{...p,pointBands:p.pointBands.map((b,j)=>j===i?{...b,points:Number(e.target.value)}:b)}:p)}/></label><button className={button} disabled={policy.pointBands.length<=1} onClick={()=>setPolicy(p=>p?{...p,pointBands:p.pointBands.filter((_,j)=>j!==i)}:p)}>移除</button></div>)}<div className="flex gap-2"><button className={button} onClick={()=>setPolicy(p=>p?{...p,pointBands:[...p.pointBands,{through:(p.pointBands.at(-1)?.through??0)+1,points:0}]}:p)}>新增區間</button><button className={button} disabled={saving} onClick={savePolicy}>{saving?'保存中…':'保存未來規則'}</button></div></div>:null}{policyMessage?<p role="status" className="mt-2 text-sm">{policyMessage}</p>:null}</section>
 </div>
}
