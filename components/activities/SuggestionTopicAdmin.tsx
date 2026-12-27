'use client'
import Link from 'next/link'
import { useCallback,useEffect,useRef,useState } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import type { SuggestionAdminProgram,SuggestionAdminSubmission,SuggestionBadge,SuggestionSection } from '@/lib/topic-suggestion-view'
import { suggestionDate,suggestionRewardLabel } from '@/lib/topic-suggestion-view'
import { USER_REWARD_MAX_AMOUNT } from '@/lib/user-reward-constants'
import { SuggestionPager,SuggestionSubmissionCard,suggestionButton,suggestionFetch,suggestionInput,suggestionPanel,suggestionPrimary } from './SuggestionTopicShared'

type ProgramChoice={activityId:string;enabled:boolean;Activity:{title:string;description:string}}
type SectionDraft={id?:string;version?:number;name:string;description:string;enabled:boolean;rewardPoints:string;badgeId:string;sortOrder:string}
type Decision={kind:'toggle';enabled:boolean}|{kind:'review';row:SuggestionAdminSubmission;decision:'APPROVE'|'REJECT'}
const base='/api/admin/topic-suggestions'
const newSection=():SectionDraft=>({name:'',description:'',enabled:true,rewardPoints:'',badgeId:'',sortOrder:'0'})
const patch=(body:object,method='PATCH'):RequestInit=>({method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
const errorText=(cause:unknown)=>cause instanceof Error?cause.message:'操作未完成，请重试'
function editDraft(section:SuggestionSection):SectionDraft{
  return {id:section.id,version:section.version,name:section.name,description:section.description,enabled:section.enabled,rewardPoints:String(section.rewardPoints),badgeId:section.badgeId||'',sortOrder:String(section.sortOrder)}
}
export function SuggestionTopicAdmin({canManageRewards}:{canManageRewards:boolean}){
  const [programs,setPrograms]=useState<ProgramChoice[]>([]),[activityId,setActivityId]=useState('')
  const [program,setProgram]=useState<SuggestionAdminProgram|null>(null),[page,setPage]=useState(1)
  const [listLoading,setListLoading]=useState(true),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false)
  const [newTitle,setNewTitle]=useState(''),[newDescription,setNewDescription]=useState('')
  const [draft,setDraft]=useState<SectionDraft>(newSection),[badges,setBadges]=useState<SuggestionBadge[]>([]),[badgeError,setBadgeError]=useState('')
  const [error,setError]=useState(''),[message,setMessage]=useState(''),[reason,setReason]=useState(''),[decision,setDecision]=useState<Decision|null>(null)
  const active=useRef(true),busyRef=useRef(false),listRef=useRef<AbortController|null>(null),detailRef=useRef<AbortController|null>(null),actionRef=useRef<AbortController|null>(null)
  useEffect(()=>{active.current=true;return()=>{active.current=false;listRef.current?.abort();detailRef.current?.abort();actionRef.current?.abort()}},[])
  const loadList=useCallback(async()=>{
    listRef.current?.abort();const controller=new AbortController();listRef.current=controller
    setListLoading(true)
    try{const data=await suggestionFetch<{programs:ProgramChoice[]}>(base,{signal:controller.signal})
      if(active.current&&!controller.signal.aborted){setPrograms(data.programs);setActivityId(current=>data.programs.some(row=>row.activityId===current)?current:data.programs[0]?.activityId||'')}
    }catch(cause){if(active.current&&!controller.signal.aborted)setError(errorText(cause))}
    finally{if(active.current&&!controller.signal.aborted)setListLoading(false)}
  },[])
  useEffect(()=>{void loadList()},[loadList])
  const loadDetail=useCallback(async(id:string,target=1)=>{
    detailRef.current?.abort();if(!id)return
    const controller=new AbortController();detailRef.current=controller;setLoading(true)
    try{const data=await suggestionFetch<SuggestionAdminProgram>(base+'/'+encodeURIComponent(id)+'?page='+target,{signal:controller.signal})
      if(!controller.signal.aborted&&active.current){setProgram(data);setPage(data.pagination.page)}
    }catch(cause){if(!controller.signal.aborted&&active.current)setError(errorText(cause))}
    finally{if(!controller.signal.aborted&&active.current)setLoading(false)}
  },[])
  useEffect(()=>{
    setProgram(null);setPage(1);setDraft(newSection());setDecision(null);setReason('')
    if(activityId)void loadDetail(activityId,1)
  },[activityId,loadDetail])
  useEffect(()=>{
    if(!canManageRewards)return
    const controller=new AbortController()
    void suggestionFetch<{badges:SuggestionBadge[]}>('/api/admin/activities/badges',{signal:controller.signal}).then(data=>{if(!controller.signal.aborted)setBadges(data.badges)}).catch(()=>{if(!controller.signal.aborted)setBadgeError('可配置勋章暂时无法读取')})
    return()=>controller.abort()
  },[canManageRewards])
  const locked=busy||loading||!canManageRewards
  async function action(work:(signal:AbortSignal)=>Promise<void>){
    if(busyRef.current||!canManageRewards)return
    busyRef.current=true;setBusy(true);setError('');setMessage('')
    const controller=new AbortController();actionRef.current=controller
    try{await work(controller.signal)}
    catch(cause){if(active.current&&!controller.signal.aborted)setError(errorText(cause))}
    finally{busyRef.current=false;if(active.current)setBusy(false)}
  }
  async function create(){
    if(!newTitle.trim()||!newDescription.trim())return
    await action(async signal=>{
      const data=await suggestionFetch<{id:string;title:string}>(base,{...patch({title:newTitle.trim(),description:newDescription.trim()},'POST'),signal})
      if(!active.current||signal.aborted)return
      setNewTitle('');setNewDescription('');setPrograms(current=>[{activityId:data.id,enabled:false,Activity:{title:data.title,description:newDescription.trim()}},...current])
      setActivityId(data.id);setMessage('建议话题已创建，默认暂停投稿。请配置分区后明确开放。');void loadList()
    })
  }
  async function saveSection(){
    if(!activityId||!draft.name.trim()||locked)return
    const rewardPoints=Number(draft.rewardPoints),sortOrder=Number(draft.sortOrder)
    if(!Number.isSafeInteger(rewardPoints)||rewardPoints<1||rewardPoints>USER_REWARD_MAX_AMOUNT||!Number.isSafeInteger(sortOrder)||sortOrder<0||sortOrder>100000){
      setError('请填写有效的挂号费和分区顺序');return
    }
    await action(async signal=>{
      const payload={action:'section',...(draft.id?{sectionId:draft.id,version:draft.version}:{}),name:draft.name.trim(),description:draft.description.trim(),enabled:draft.enabled,rewardPoints,badgeId:draft.badgeId||null,sortOrder}
      await suggestionFetch<SuggestionSection>(base+'/'+encodeURIComponent(activityId),{...patch(payload),signal})
      if(!active.current||signal.aborted)return
      setDraft(newSection());setMessage('分区已保存。历史投稿的奖励快照不会被修改。');await loadDetail(activityId,page)
    })
  }
  async function applyDecision(){
    if(!activityId||!decision||locked)return
    const snapshot=decision
    if(snapshot.kind==='review'&&snapshot.decision==='REJECT'&&!reason.trim()){setError('请输入未通过原因');return}
    await action(async signal=>{
      if(snapshot.kind==='toggle'){
        await suggestionFetch(base+'/'+encodeURIComponent(activityId),{...patch({action:'toggle',enabled:snapshot.enabled}),signal})
        if(active.current&&!signal.aborted){setPrograms(rows=>rows.map(row=>row.activityId===activityId?{...row,enabled:snapshot.enabled}:row));setMessage(snapshot.enabled?'已开放投稿':'已暂停新的投稿，历史记录及待审核稿件保留')}
      }else{
        await suggestionFetch(base+'/'+encodeURIComponent(activityId)+'/review',{...patch({submissionId:snapshot.row.id,decision:snapshot.decision,reason:reason.trim()},'POST'),signal})
        if(active.current&&!signal.aborted)setMessage(snapshot.decision==='APPROVE'?'审核通过，按投稿快照完成奖励。':'已记录未通过及审核原因。')
      }
      if(!active.current||signal.aborted)return
      setDecision(null);setReason('');await loadDetail(activityId,page)
    })
  }
  const badgeLabels=[...badges,...(program?.badges||[]).filter(item=>!badges.some(badge=>badge.id===item.id))]
  return <div className="min-w-0 space-y-4" data-suggestion-admin>
    <header className={suggestionPanel}><Link href="/admin/activities" className="text-sm font-bold text-[var(--primary)]">← 活动中心管理</Link><h1 className="text-2xl font-black">建议话题管理</h1><p className="text-sm leading-6">独立长期建议 / BUG 投稿模式。没有结束日期和公开讨论区，每个分区可以设置不同奖励。通过人工审核后按投稿时的奖励快照发放；重复内容由审核人员判断。</p>{!canManageRewards?<p className="text-sm text-[var(--foreground-muted)]">当前账号仅有活动查看权限；创建、配置及审核发奖需要用户奖励管理权限。</p>:null}</header>
    {error?<p role="alert" className={suggestionPanel+' text-[var(--danger)]'}>{error} <button className={suggestionButton} type="button" disabled={busy} onClick={()=>{setError('');void loadList();if(activityId)void loadDetail(activityId,page)}}>重新读取</button></p>:null}
    {message?<p role="status" className={suggestionPanel+' text-[var(--success)]'}>{message}</p>:null}
    {canManageRewards?<section className={suggestionPanel} aria-label="创建建议话题"><h2 className="text-lg font-bold">创建建议话题（长期）</h2>
      <form className="space-y-3" onSubmit={event=>{event.preventDefault();void create()}}><label className="block space-y-1 text-sm font-bold">话题标题<input aria-label="话题标题" className={suggestionInput} required maxLength={100} disabled={busy} value={newTitle} onChange={event=>setNewTitle(event.target.value)}/></label><label className="block space-y-1 text-sm font-bold">活动说明<textarea aria-label="活动说明" className={suggestionInput+' min-h-24'} required maxLength={8000} disabled={busy} value={newDescription} onChange={event=>setNewDescription(event.target.value)}/></label>
        <button type="submit" className={suggestionPrimary} disabled={busy||!newTitle.trim()||!newDescription.trim()}>创建建议话题</button>
      </form></section>:null}
    <section className={suggestionPanel}><label className="block space-y-2 text-sm font-bold">选择建议话题<select aria-label="选择建议话题" className={suggestionInput} value={activityId} disabled={busy||listLoading} onChange={event=>{setError('');setMessage('');setActivityId(event.target.value)}}><option value="">请选择</option>{programs.map(row=><option value={row.activityId} key={row.activityId}>{row.Activity.title} · {row.enabled?'开放':'暂停'}</option>)}</select></label>
      {listLoading?<p role="status">读取建议话题…</p>:null}
      {activityId&&program?<div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-bold">{program.enabled?'开放投稿':'暂停投稿'} · 长期征集</span><Link className={suggestionButton} target="_blank" href={'/activities/'+activityId}>查看前台</Link><button type="button" disabled={locked} className={suggestionButton} onClick={()=>{setError('');setDecision({kind:'toggle',enabled:!program.enabled})}}>{program.enabled?'暂停投稿':'开放投稿'}</button></div>:null}
    </section>
    {loading&&!program?<p role="status">读取分区和投稿记录…</p>:null}
    {program?<><section className={suggestionPanel} aria-label="投稿分区管理">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">分区及独立奖励</h2>{canManageRewards?<button className={suggestionButton} type="button" disabled={locked} onClick={()=>{setDraft(newSection());setError('')}}>新增分区</button>:null}</div>
      {program.sections.length?program.sections.map(section=><div key={section.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-sm border border-[var(--border)] p-3"><div className="min-w-0 flex-1 space-y-1"><p className="break-words font-bold">{section.name} · {section.enabled?'开放':'暂停'} · v{section.version}</p><p className="whitespace-pre-wrap break-words text-xs">{section.description}</p><p className="break-words text-sm text-[var(--primary)]">{suggestionRewardLabel(section.rewardPoints,section.badgeId,badgeLabels)}</p></div>{canManageRewards?<button type="button" className={suggestionButton} disabled={locked} aria-label={'编辑分区 '+section.name} onClick={()=>{setDraft(editDraft(section));setError('')}}>编辑</button>:null}</div>):<p className="text-sm text-[var(--foreground-muted)]">暂无分区，先新增分区后开放投稿。</p>}
      {canManageRewards?<form className="space-y-3 border-t border-[var(--border)] pt-4" aria-label="分区奖励编辑" onSubmit={event=>{event.preventDefault();void saveSection()}}>
        <h3 className="text-base font-bold">{draft.id?'编辑分区 v'+draft.version:'新增分区'}</h3>
        <label className="block space-y-1 text-sm font-bold">分区名称<input aria-label="分区名称" className={suggestionInput} required maxLength={100} disabled={locked} value={draft.name} onChange={event=>setDraft(current=>({...current,name:event.target.value}))}/></label>
        <label className="block space-y-1 text-sm font-bold">分区说明<textarea aria-label="分区说明" className={suggestionInput+' min-h-20'} maxLength={500} disabled={locked} value={draft.description} onChange={event=>setDraft(current=>({...current,description:event.target.value}))}/></label>
        <div className="grid gap-3 sm:grid-cols-2"><label className="block space-y-1 text-sm font-bold">挂号费奖励<input aria-label="挂号费奖励" className={suggestionInput} required type="number" min={1} max={USER_REWARD_MAX_AMOUNT} step={1} disabled={locked} value={draft.rewardPoints} onChange={event=>setDraft(current=>({...current,rewardPoints:event.target.value}))}/></label>
        <label className="block space-y-1 text-sm font-bold">勋章奖励（可选）<select aria-label="勋章奖励" className={suggestionInput} disabled={locked} value={draft.badgeId} onChange={event=>setDraft(current=>({...current,badgeId:event.target.value}))}><option value="">无勋章（仅挂号费）</option>{draft.badgeId&&!badges.some(badge=>badge.id===draft.badgeId)?<option value={draft.badgeId}>当前勋章（不可新选）</option>:null}{badges.map(badge=><option key={badge.id} value={badge.id}>{badge.name}</option>)}</select></label>
        <label className="block space-y-1 text-sm font-bold">显示顺序<input aria-label="显示顺序" className={suggestionInput} required disabled={locked} type="number" min={0} max={100000} step={1} value={draft.sortOrder} onChange={event=>setDraft(current=>({...current,sortOrder:event.target.value}))}/></label>
        <label className="flex min-h-11 items-center gap-2 text-sm font-bold"><input type="checkbox" disabled={locked} checked={draft.enabled} onChange={event=>setDraft(current=>({...current,enabled:event.target.checked}))}/> 此分区开放投稿</label></div>
        {badgeError?<p role="alert" className="text-xs text-[var(--danger)]">{badgeError}</p>:null}
        <p className="text-xs text-[var(--foreground-muted)]">保存只影响之后的新投稿，待审核旧稿继续使用旧奖励快照。</p>
        <button type="submit" className={suggestionPrimary} disabled={locked||!draft.name.trim()||!draft.rewardPoints}>保存分区</button>
      </form>:null}
    </section><section className={suggestionPanel} aria-label="私有投稿审核"><h2 className="text-lg font-bold">私有投稿及审核记录 · 共 {program.pagination.total} 条</h2>
      {program.submissions.length?program.submissions.map(row=><SuggestionSubmissionCard key={row.id} activityId={activityId} row={row} badges={badgeLabels} admin>
        <p className="break-words text-sm">投稿人：{row.User.nickname}（UID {row.User.uid}） · 本话题累计 {row.userCounts?.total??'—'} 次 / 通过 {row.userCounts?.approved??'—'} 次 · 本分区 {row.userCounts?.sections[row.sectionId]?.total??'—'} 次</p>
        {row.reviewedByUid!=null?<p className="text-xs text-[var(--foreground-muted)]">审核人 UID {row.reviewedByUid} · {suggestionDate(row.reviewedAt)}</p>:null}
        {canManageRewards&&row.status==='PENDING'&&!row.selfOwned?<div className="flex flex-wrap gap-2">
          <button className={suggestionPrimary} type="button" disabled={locked} onClick={()=>{setError('');setReason('');setDecision({kind:'review',row,decision:'APPROVE'})}}>通过并发放奖励</button>
          <button className={suggestionButton+' !text-[var(--danger)]'} type="button" disabled={locked} onClick={()=>{setError('');setReason('');setDecision({kind:'review',row,decision:'REJECT'})}}>不通过</button>
        </div>:row.selfOwned&&row.status==='PENDING'?<p className="text-xs">不能审核自己的投稿。</p>:null}
      </SuggestionSubmissionCard>):<p className="text-sm text-[var(--foreground-muted)]">暂无投稿记录。</p>}
      <SuggestionPager pagination={program.pagination} busy={busy||loading} onPage={target=>void loadDetail(activityId,target)}/>
    </section></>:null}
    <ConfirmDialog open={Boolean(decision)} title={decision?.kind==='toggle'?(decision.enabled?'确认开放投稿？':'确认暂停投稿？'):decision?.kind==='review'&&decision.decision==='APPROVE'?'确认审核通过并发放奖励？':'确认不通过？'} tone={decision?.kind==='review'&&decision.decision==='REJECT'?'danger':'default'} description={decision?.kind==='toggle'?(decision.enabled?'开放后用户可选择可用分区独立投稿。':'仅暂停新稿，历史记录和待审核投稿仍保留。'):decision?.kind==='review'&&decision.decision==='APPROVE'?'本次以投稿时的分区和奖励快照发放：'+suggestionRewardLabel(decision.row.rewardPoints,decision.row.badgeId,badgeLabels)+'。重复内容由你人工判断，确认后不可撤回。':'未通过不发放任何奖励，请填写原因。'} loading={busy} error={error} confirmDisabled={decision?.kind==='review'&&decision.decision==='REJECT'&&!reason.trim()} onCancel={()=>{if(!busyRef.current){setDecision(null);setReason('');setError('')}}} onConfirm={()=>void applyDecision()}>
      {decision?.kind==='review'&&decision.decision==='REJECT'?<label className="mt-3 block space-y-1 text-sm font-bold">未通过原因<textarea aria-label="未通过原因" className={suggestionInput+' min-h-24'} maxLength={500} disabled={busy} value={reason} onChange={event=>setReason(event.target.value)}/></label>:null}
    </ConfirmDialog>
  </div>
}
