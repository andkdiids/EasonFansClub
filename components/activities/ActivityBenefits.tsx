'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { activityDateLabel } from '@/lib/activity'
import type { ActivityBenefit } from '@/lib/activity-benefits'

const states:Record<ActivityBenefit['state'],string>={
  OWNED:'已获得',NOT_JOINED:'尚未参与',PENDING_CHECK_IN:'待完成核销',PENDING_GRANT:'待发放',PENDING_APPROVAL:'待审核',UNAVAILABLE:'活动已取消',
}
const conditions:Record<ActivityBenefit['condition'],string>={
  CHECK_IN:'完成现场核销', AFTER_ACTIVITY:'报名后于活动结束发放', APPROVAL:'活动审核通过',
}
function obtainLabel(item:ActivityBenefit) {
  if(!item.grantAt)return conditions[item.condition]
  const condition=item.condition==='AFTER_ACTIVITY'?'报名并完成活动':conditions[item.condition]
  return condition+' · 计划 '+activityDateLabel(item.grantAt)+' 发放'
}

export function ActivityBenefits({items}:{items:ActivityBenefit[]}) {
  const title=useId()
  const dialog=useRef<HTMLDialogElement>(null)
  const [selected,setSelected]=useState<ActivityBenefit|null>(null)
  const [ready,setReady]=useState(false)
  useEffect(()=>setReady(true),[])
  useEffect(()=>{ if(selected && !dialog.current?.open) dialog.current?.showModal() },[selected])
  if (!items.length) return null
  return <section className="border-t border-[var(--border)] pt-4" aria-labelledby={title} data-activity-benefits-ready={ready}>
    <h2 id={title} className="text-base font-bold">活动福利</h2>
    <ul className="mt-2 space-y-2">
      {items.map(item=><li key={item.kind+item.id} className="flex min-w-0 items-center gap-3 rounded-xl bg-[var(--surface)] p-2.5">
        {item.imageUrl ? <button type="button" aria-label={'放大查看'+item.name} onClick={()=>setSelected(item)} className="group grid size-20 shrink-0 place-items-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--primary)] sm:size-24">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={item.imageUrl} alt="" width="96" height="96" loading="lazy" className="size-full object-contain motion-safe:transition-transform motion-safe:group-hover:scale-105 motion-safe:group-active:scale-95" />
        </button> : null}
        <div className="min-w-0 py-1 text-sm">
          <p className="text-[11px] font-medium text-[var(--primary)]">{item.kind==='BADGE'?'活动限定勋章':'活动头像框'}</p>
          <p className="my-0.5 break-words font-bold">{item.name}</p>
          <p className="text-xs leading-relaxed text-[var(--foreground-muted)]">{obtainLabel(item)}</p>
          <p className="mt-1 text-xs font-semibold text-[var(--primary)]">{states[item.state]}</p>
        </div>
      </li>)}
    </ul>
    <dialog ref={dialog} onClose={()=>setSelected(null)} onClick={event=>{if(event.target===event.currentTarget)event.currentTarget.close()}}
      className="activity-benefit-dialog m-auto w-[min(calc(100%-2rem),24rem)] rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 text-[var(--foreground)] backdrop:bg-slate-950/60" aria-label={selected?.name||'福利预览'}>
      {selected ? <div className="grid place-items-center gap-3 text-center">
        <button type="button" className="justify-self-end px-2 text-sm" onClick={()=>dialog.current?.close()} aria-label="关闭福利预览">✕</button>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={selected.imageUrl||undefined} alt={selected.name} className="max-h-[55dvh] w-full object-contain" />
        <h3 className="font-bold">{selected.name}</h3>
        <p className="text-sm text-[var(--foreground-muted)]">{obtainLabel(selected)} · {states[selected.state]}</p>
      </div> : null}
    </dialog>
  </section>
}
