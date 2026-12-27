'use client'
import { useState } from 'react'
import type { SuggestionBadge,SuggestionImage,SuggestionPagination,SuggestionSubmission } from '@/lib/topic-suggestion-view'
import { suggestionDate,suggestionImageHref,suggestionRewardLabel } from '@/lib/topic-suggestion-view'

export const suggestionPanel='min-w-0 space-y-4 rounded-sm border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5'
export const suggestionInput='block w-full min-w-0 rounded-sm border border-[var(--border)] bg-[var(--surface)] p-3 text-sm text-[var(--foreground)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--primary)] disabled:opacity-60'
export const suggestionButton='inline-flex min-h-11 items-center justify-center gap-2 rounded-sm border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold text-[var(--foreground)] disabled:opacity-50'
export const suggestionPrimary=suggestionButton+' !border-[var(--primary)] !bg-[var(--primary)] !text-[var(--primary-foreground)]'
export class SuggestionHttpError extends Error{
  constructor(message:string,readonly status:number,readonly code:string){super(message)}
}
export async function suggestionFetch<T>(url:string,init:RequestInit={}):Promise<T>{
  const controller=new AbortController(),parent=init.signal
  const cancel=()=>controller.abort()
  if(parent?.aborted)cancel()
  parent?.addEventListener('abort',cancel,{once:true})
  const timeout=setTimeout(cancel,init.body instanceof FormData?120_000:45_000)
  try{
    const response=await fetch(url,{credentials:'same-origin',cache:'no-store',...init,signal:controller.signal})
    const data=await response.json().catch(()=>null)
    if(!response.ok)throw new SuggestionHttpError(data?.message||'操作未完成，请稍后重试',response.status,data?.code||'')
    if(!data)throw new Error('暂时无法确认请求结果，请重试')
    return data as T
  }finally{clearTimeout(timeout);parent?.removeEventListener('abort',cancel)}
}
export function SuggestionImagePreview({src,alt,privateLink=false}:{src:string;alt:string;privateLink?:boolean}){
  const [failed,setFailed]=useState(false)
  return <div className="min-w-0 overflow-hidden rounded-sm border border-[var(--border)] bg-[var(--surface-subtle)]">
    {failed?<p className="grid h-28 place-items-center p-2 text-center text-xs text-[var(--foreground-muted)]">此图片暂无法预览</p>:
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt={alt} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={()=>setFailed(true)} className="h-28 w-full object-contain"/>}
    {privateLink?<a href={src} target="_blank" rel="noopener noreferrer" className="block px-2 py-2 text-center text-xs font-bold text-[var(--primary)]">查看原图 ↗</a>:null}
  </div>
}
export function SuggestionImages({activityId,images,admin=false}:{activityId:string;images:SuggestionImage[];admin?:boolean}){
  if(!images.length)return null
  return <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-label="投稿图片">{images.map((image,index)=><SuggestionImagePreview key={image.id} src={suggestionImageHref(activityId,image.id,admin)} alt={'投稿附件 '+(index+1)} privateLink/>)}</div>
}
const statusLabels={PENDING:'待审核',APPROVED:'已通过',REJECTED:'未通过'} as const
export function SuggestionSubmissionCard({activityId,row,badges,admin=false,children}:{activityId:string;row:SuggestionSubmission;badges:SuggestionBadge[];admin?:boolean;children?:React.ReactNode}){
  return <article className={suggestionPanel+' !space-y-3 !p-3'} data-suggestion-submission={row.id}>
    <header className="flex min-w-0 flex-wrap items-center justify-between gap-2"><h3 className="min-w-0 break-words text-base font-bold">{row.sectionName}</h3><span className="rounded-sm border border-[var(--border)] px-2 py-1 text-xs font-bold">{statusLabels[row.status]}</span></header>
    <p className="text-xs text-[var(--foreground-muted)]">提交于 {suggestionDate(row.submittedAt)} · 奖励配置 v{row.ruleVersion}</p>
    <p className="whitespace-pre-wrap break-words text-sm leading-6">{row.body}</p>
    <SuggestionImages activityId={activityId} images={row.Images} admin={admin}/>
    <p className="text-sm font-bold">投稿时约定奖励：{suggestionRewardLabel(row.rewardPoints,row.badgeId,badges)}</p>
    {row.reviewedAt?<p className="text-xs text-[var(--foreground-muted)]">审核时间：{suggestionDate(row.reviewedAt)}</p>:null}
    {row.status==='APPROVED'&&row.rewardedAt?<p className="text-sm font-semibold text-[var(--success)]">已发放 {row.rewardPoints.toLocaleString('zh-CN')} 挂号费{row.badgeId?(row.badgeRewardFulfilled?'；勋章已履约（已有不重复发放）':'；勋章履约待核对'):''} · {suggestionDate(row.rewardedAt)}</p>:null}
    {row.rejectReason?<p className="whitespace-pre-wrap break-words text-sm text-[var(--foreground-muted)]">审核说明：{row.rejectReason}</p>:null}
    {children}
  </article>
}
export function SuggestionPager({pagination,busy=false,onPage}:{pagination:SuggestionPagination;busy?:boolean;onPage:(page:number)=>void}){
  if(pagination.totalPages<=1)return null
  return <nav aria-label="投稿分页" className="flex flex-wrap items-center justify-between gap-2">
    <button type="button" className={suggestionButton} disabled={busy||pagination.page<=1} onClick={()=>onPage(pagination.page-1)}>上一页</button>
    <span className="text-xs text-[var(--foreground-muted)]">第 {pagination.page} / {pagination.totalPages} 页 · 共 {pagination.total} 条</span>
    <button type="button" className={suggestionButton} disabled={busy||pagination.page>=pagination.totalPages} onClick={()=>onPage(pagination.page+1)}>下一页</button>
  </nav>
}
