'use client'
import Link from 'next/link'
import Image from 'next/image'
import { useEffect,useState } from 'react'
import { SafeAvatar } from '@/components/SafeAvatar'
import styles from './angelGiftRanking.module.css'

type Kind='FORTUNE'|'BLACK'
type Scope='current'|'past'|'history'|'archive'
type Period={id:string;title:string;coverUrl:string|null;startsAt:string|null;endsAt:string|null;status:string;sealed?:boolean;ready?:boolean;historicalIncomplete?:boolean}
type Progress={collected:number;total:number|null}
type Person={uid:number|null;nickname:string;avatarUrl:string|null}
type Row={user:Person;rank:number;score?:number;complete?:boolean|null;progress?:Progress|null;points?:number;listed?:number;bestRank?:number|null;participated?:number;validDraws?:number;historicalActualPeriods?:number;historicalActual?:boolean}
type My={user?:Person;rank:number|null;actualDraws?:number;score?:number|null;complete?:boolean|null;progress?:Progress|null;syncing?:boolean;locked?:boolean;points?:number;listed?:number;bestRank?:number|null;participated?:number;validDraws?:number;historicalActualPeriods?:number;historicalActual?:boolean;rankReason?:string;referenceRank?:number|null}
type Stats={periodDraws:number;periodParticipants:number;periodComplete:number;lifetimeDraws:number;lifetimeParticipants:number}
type RecordView={id:string;title:string;coverUrl:string|null;startsAt:string|null;endsAt:string|null;sealed:boolean;status?:string;evidence:string;syncing:boolean;actualDraws:number;cost:number;freeDraws:number;singles:number;fives:number;tens:number;repeatedBadgeDraws:number;distinctBadges:number;firstDrawAt:string|null;lastDrawAt:string|null;completedAt:string|null;completionOrdinal:number|null;extraDraws:number|null;collected:number;total:number|null;complete:boolean|null;fortuneRank:number|null;blackRank:number|null;fortuneScore:number|null;blackScore:number|null;historicalActual?:boolean}
type Board={periods?:Period[];current?:Period|null;kind:Kind;page:number;pageSize:number;total:number;rows:Row[];my:My|null;stats:Stats;reference?:boolean;referenceUnsettled?:boolean}
type Archive={lifetimeDraws:number;lifetimeCost:number;currentDraws:number;participated:number;completed:number;fastest:number|null;syncing:boolean;records:RecordView[];total:number;page:number;pageSize:number}
const fmt=(n:number|null|undefined)=>n===null||n===undefined?'—':n.toLocaleString('zh-HK')
const date=(value:string|null|undefined)=>value?new Intl.DateTimeFormat('zh-HK',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value)):'—'
const time=(value:string|null|undefined)=>value?new Intl.DateTimeFormat('zh-HK',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(value)):'—'
const complete=(v:boolean|null|undefined)=>v===true?'已集齊':v===false?'未集齊':'—'
const progress=(p:Progress|null|undefined)=>!p?'—':p.total===null?`${p.collected}枚已收藏`:`${p.collected}/${p.total}`
const rankName=(rank:number|null|undefined)=>rank?`第 ${rank} 名`:'暫未上榜'

const myRankName=(my:My|null)=>my?.syncing?'紀錄同步中':my?.rank?rankName(my.rank):my?.referenceRank?'參考 '+rankName(my.referenceRank):my?.rankReason==='NOT_PARTICIPATED'?'暫未參與':my?.rankReason==='NOT_COMPLETE'?'尚未集齊':my?.rankReason==='HISTORICAL_INCOMPLETE'?'暫未上榜':my?.rankReason==='NOT_SETTLED'?'尚無已結算成績':'暫未上榜'
const archiveRank=(rank:number|null,r:RecordView,fortune:boolean)=>rank?rankName(rank):r.syncing?'紀錄同步中':fortune&&r.complete===false?'尚未集齊':r.evidence!=='VERIFIED'?'暫未上榜':'暫未上榜'
function UserIdentity({person,ownLabel}:{person:Person;ownLabel?:string}){
  const content=<><span className={styles.avatar}><SafeAvatar src={person.avatarUrl} name={person.nickname} uid={person.uid} className="h-full w-full rounded-full" textClassName="text-xs"/></span><span className={styles.identityText}><span className={styles.nickname}>{person.nickname}</span>{ownLabel?<small className={styles.historyMark}>{ownLabel}</small>:null}</span></>
  return person.uid!==null?<Link className={styles.identity} href={'/user/'+String(person.uid).padStart(5,'0')}>{content}</Link>:<div className={styles.identity}>{content}</div>
}
function RankingRow({row,history,reference,isOwn=false,rankLabel}:{row:Omit<Row,'rank'>&{rank:number|null};history:boolean;reference:boolean;isOwn?:boolean;rankLabel?:string}){
  return <div className={styles.boardRow} data-own={isOwn||undefined} aria-label={isOwn?'我的排名':undefined}><span className={styles.rank} data-top={row.rank!==null&&row.rank<=3?row.rank:undefined}>{row.rank??'—'}</span><UserIdentity person={row.user} ownLabel={isOwn?'我的排名'+(rankLabel?' · '+rankLabel:''):undefined}/><div className={styles.scoreGroup}><strong className={styles.score}>{history&&reference?'參考':fmt(history?row.points:row.score)}{history?(reference?'':' 分'):' 次'}</strong>{history?<small className={styles.drawTotal}>{fmt(row.validDraws)} 次{(row.historicalActualPeriods??0)>0?<span className={styles.historyMark}>歷史統計</span>:null}</small>:row.historicalActual?<small className={styles.historyMark}>歷史統計</small>:null}</div><div className={styles.boardProgress}>{history?<><span>{fmt(row.listed)} / {fmt(row.participated)} 期</span><small>{reference?'不計積分':'最佳 '+rankName(row.bestRank)}</small></>:<><span>{progress(row.progress)}</span>{row.complete==null?null:<small>{complete(row.complete)}</small>}</>}</div></div>
}
function Pager({page,pages,onChange}:{page:number;pages:number;onChange:(page:number)=>void}){
  return pages>1?<nav className={styles.pager} aria-label="榜單分頁"><button disabled={page<=1} onClick={()=>onChange(page-1)}>上一頁</button><span>{page} / {pages}</span><button disabled={page>=pages} onClick={()=>onChange(page+1)}>下一頁</button></nav>:null
}
function ArchiveRecord({record:r}:{record:RecordView}){
  return <details className={styles.record}><summary><div className={styles.recordIdentity}>{r.coverUrl?<Image unoptimized src={r.coverUrl} alt="" width={42} height={42} className={styles.recordCover}/>:null}<div><strong>{r.title}</strong><small>{date(r.startsAt)} 至 {date(r.endsAt)} · {r.sealed?'已封存':r.status==='ACTIVE'?'進行中':r.status==='ENDED'?'已結束待封存':'未封存'}</small></div></div><div className={styles.recordCount}><strong>{fmt(r.actualDraws)} 次</strong><small>{complete(r.complete)} · {progress({collected:r.collected,total:r.total})}</small></div></summary><div className={styles.recordDetail}>
    {r.syncing?<p className={styles.notice}>新紀錄正在同步，排行榜成績以已核驗流水為準。</p>:r.historicalActual?<p className={styles.notice}>歷史統計：首次集齊次數無法核驗，以實際執藥次數為榜單成績。</p>:null}
    <dl className={styles.detailGrid}>{[
      ['首次集齊',r.completionOrdinal===null?(r.complete===false?'未集齊':'—'):fmt(r.completionOrdinal)+'次'],['幸災樂禍',archiveRank(r.fortuneRank,r,true)],['黑面',archiveRank(r.blackRank,r,false)],['掛號費消耗',fmt(r.cost)],['免費執藥',fmt(r.freeDraws)],['單抽操作',fmt(r.singles)],['五連抽操作',fmt(r.fives)],['十連抽操作',fmt(r.tens)],['集齊後額外執藥',fmt(r.extraDraws)],['不同勳章',fmt(r.distinctBadges)],['重複勳章',fmt(r.repeatedBadgeDraws)],['首次執藥',time(r.firstDrawAt)],['最近執藥',time(r.lastDrawAt)],['首次集齊時間',time(r.completedAt)]
    ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </div></details>
}
export function AngelGiftRankingPanel({initialScope,initialCampaignId}:{initialScope:Scope;initialCampaignId?:string}){
  const [scope,setScope]=useState<Scope>(initialScope),[kind,setKind]=useState<Kind>('FORTUNE'),[campaignId,setCampaignId]=useState(initialCampaignId??''),[periods,setPeriods]=useState<Period[]>([]),[page,setPage]=useState(1)
  const [board,setBoard]=useState<Board|null>(null),[archive,setArchive]=useState<Archive|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState('')
  useEffect(()=>{
    const abort=new AbortController();setBusy(true);setError('');setBoard(null);setArchive(null)
    const invalid=()=>{abort.abort();setBoard(null);setArchive(null);setPeriods([]);setBusy(false)}
    window.addEventListener('ecfc:account-view-invalidated',invalid)
    const query=new URLSearchParams({scope:scope==='history'?'history':scope==='archive'?'archive':'period',kind,page:String(page)})
    if(scope==='past'&&campaignId||scope==='current'&&initialCampaignId&&campaignId)query.set('campaignId',campaignId)
    void fetch('/api/angel-gift/ranking?'+query,{cache:'no-store',signal:abort.signal}).then(async response=>{
      const result=await response.json().catch(()=>null)
      if(abort.signal.aborted)return
      if(!response.ok||!result?.ok)throw Error('資料暫時無法讀取，請稍後重試。')
      if(scope==='archive')setArchive(result.data)
      else{setBoard(result.data);if(result.data.periods)setPeriods(result.data.periods)}
      setBusy(false)
    }).catch(error=>{if(!abort.signal.aborted){setError(error instanceof Error?error.message:'資料暫時無法讀取');setBusy(false)}})
    return()=>{abort.abort();window.removeEventListener('ecfc:account-view-invalidated',invalid)}
  },[scope,kind,page,campaignId,initialCampaignId])
  function changeScope(next:Scope){if(next==='past'){const past=periods.find(p=>p.status==='ENDED');setCampaignId(past?.id??'')}else if(next==='current')setCampaignId('');setScope(next);setPage(1)}
  const history=scope==='history'
  return <main className={styles.page} data-kind={kind}>
    <header className={styles.header}><Link href="/angel-gift" className={styles.back}>‹ 返回天使的禮物</Link><h1>{scope==='archive'?'我的執藥檔案':'執藥風雲榜'}</h1><p>{scope==='archive'?'每一次收藏，都有紀錄。':'同一個藥櫃，不一樣的命運。'}</p></header>
    <nav className={styles.scopeTabs} aria-label="榜單範圍">{([['current','本期榜單'],['past','往期榜單'],['history','歷史總榜'],['archive','我的檔案']] as const).map(([value,label])=><button key={value} aria-pressed={scope===value} onClick={()=>changeScope(value)}>{label}</button>)}</nav>
    {scope==='past'?<label className={styles.select}><span>選擇期數</span><select value={campaignId||board?.current?.id||''} onChange={event=>{setCampaignId(event.target.value);setPage(1)}}>{periods.filter(p=>p.status==='ENDED'||p.id===campaignId).map(p=><option key={p.id} value={p.id}>{p.title} · {date(p.startsAt)}</option>)}</select></label>:null}
    {scope!=='archive'?<div className={styles.boardTabs}>{([['FORTUNE','幸災樂禍','最少執藥次數集齊'],['BLACK','黑面','最多執藥次數']] as const).map(([value,label,sub])=><button key={value} data-kind={value} aria-pressed={kind===value} onClick={()=>{setKind(value);setPage(1)}}><strong>{label}</strong><small>{sub}</small></button>)}</div>:null}
    {busy?<p className={styles.notice} role="status">正在讀取紀錄…</p>:error?<p className={styles.notice} role="alert">{error}</p>:null}
    {board&&!busy&&!error?<>
      {!history&&board.current?<div className={styles.period}><strong>{board.current.title}</strong><small>{date(board.current.startsAt)} 至 {date(board.current.endsAt)}</small></div>:null}
      {board.stats?<div className={styles.stats} data-history={history?'true':undefined}>{(!history&&board.current?.ready?[['本期執藥',board.stats.periodDraws],['本期參與',board.stats.periodParticipants],['已證實集齊',board.stats.periodComplete]]:[]).concat([['歷史累計執藥',board.stats.lifetimeDraws],['歷史參與人數',board.stats.lifetimeParticipants]]).map(([label,value])=><div key={String(label)}><strong>{fmt(Number(value))}</strong><small>{label}</small></div>)}</div>:null}
      {board.current?.status==='SCHEDULED'?<p className={styles.notice}>本期尚未開始。</p>:board.current&&!board.current.ready?<p className={styles.notice}>本期榜單正在準備。</p>:null}
      {history?<details className={styles.rankingRules}><summary>積分及有效執藥次數說明</summary><p>歷期結算按名次累計積分（預設第1名100分、第2名90分、第3名80分、第4名70分、第5名60分、第6–10名50分、第11–20名30分、第21–50名10分，其後0分）。有效執藥合計：已集齊按首次集齊次數；未集齊按實際次數；歷史首次集齊不可核驗時按實際次數。只計已結算期數，積分不屬於掛號費。</p></details>:null}
      {board.reference&&board.rows.length?<p className={styles.notice}>{board.referenceUnsettled?'尚無已結算榜單，顯示現有參與者參考排名；不計正式積分。':history?'暫無正式歷史上榜成績，以下為真實執藥參考排名，不計正式積分。':'按實際收藏進度及執藥次數排列（參考排名）。'}</p>:null}
      {(board.rows.length||board.my)?<div className={styles.board} data-history={history?'true':undefined}><div className={styles.tableHead}><span>{board.reference?'參考':'排名'}</span><span>院友</span><span>{history?'積分 / 有效執藥':'執藥次數'}</span><span>{history?'上榜期數':'收藏進度'}</span></div>
      {board.my?<RankingRow isOwn history={history} reference={Boolean(board.reference||board.my.referenceRank&&!board.my.rank)} rankLabel={board.my.rank?undefined:myRankName(board.my)} row={{...board.my,user:board.my.user??{uid:null,nickname:'我的排名',avatarUrl:null},rank:board.my.rank??board.my.referenceRank??null,score:board.my.score??undefined}}/>:null}
      {board.rows.map((row,index)=><RankingRow key={row.user.uid??index} row={row} history={history} reference={Boolean(board.reference)}/>)}</div>:null}
      {!board.rows.length?<p className={styles.notice}>{board.total>0?'本頁沒有紀錄，請返回上一頁。':'暫未有符合條件的榜單紀錄。'}</p>:null}
      <Pager page={board.page} pages={Math.ceil(board.total/board.pageSize)} onChange={setPage}/>
    </>:null}
    {archive&&!busy&&!error?<>
      <div className={styles.archiveHero}><small>歷史累計執藥次數</small><strong>{fmt(archive.lifetimeDraws)} <small>次</small></strong></div>
      <div className={styles.stats}>{[['本期執藥次數',fmt(archive.currentDraws)],['累計消耗掛號費',fmt(archive.lifetimeCost)],['歷史參與期數',fmt(archive.participated)],['歷史集齊期數',fmt(archive.completed)],['最快集齊',archive.fastest===null?'未集齊':fmt(archive.fastest)+'次']].map(([label,value])=><div key={label}><strong>{value}</strong><small>{label}</small></div>)}</div>
      {archive.syncing?<p className={styles.notice}>正在核對歷史與最新紀錄，暫無法確認的成績不會被偽造。</p>:null}
      <h2 className={styles.sectionTitle}>歷期執藥檔案</h2>{archive.records.length?archive.records.map(record=><ArchiveRecord key={record.id} record={record}/>):<p className={styles.notice}>暫未有可顯示的執藥檔案。</p>}
      <Pager page={archive.page} pages={Math.ceil(archive.total/archive.pageSize)} onChange={setPage}/>
      {archive.records.length?<section className={styles.my}><h2>歷期執藥趨勢</h2>{archive.records.map(record=><div className={styles.barRow} key={record.id}><span>{record.title}</span><div className={styles.barTrack}><div style={{width:Math.max(1,100*record.actualDraws/Math.max(1,...archive.records.map(r=>r.actualDraws)))+'%'}}><span>{record.actualDraws}</span></div></div><small>{record.completionOrdinal===null?'未集齊':`集齊 ${record.completionOrdinal}`}</small></div>)}</section>:null}
    </>:null}
  </main>
}
