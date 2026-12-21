'use client'

import { useId, type ReactNode, type Ref } from 'react'
import css from './angelGiftCdDeck.module.css'

type Props = {
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
  dropTargetRef?: Ref<HTMLDivElement>
  dropState?: 'idle' | 'armed' | 'over'
  loadedDisc?: ReactNode
  onEject?: () => void
}

function TrayMark({ eject = false }: { eject?: boolean }) {
  return <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.35" aria-hidden="true">
    {eject ? <><path d="M5 13h14l-7-7zM5 17.5h14" strokeLinejoin="round" /></> : <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="2" /><path d="M14.5 6.8a5.8 5.8 0 0 1 2.7 2.7M9.5 17.2a5.8 5.8 0 0 1-2.7-2.7" strokeLinecap="round" /></>}
  </svg>
}

// Presentation only: the deck is not an audio source and cannot invoke draws.
// The caller owns tray/drop state so a modal and its drag proxy need not diverge.
export default function AngelGiftCdDeck({
  expanded, onExpandedChange, dropTargetRef, dropState = 'idle', loadedDisc, onEject,
}: Props) {
  const id = useId()
  const hasDisc = loadedDisc != null
  return <aside className={css.deck} data-cd-deck="" data-expanded={expanded || undefined} aria-label="CD 唱片机">
    <button type="button" className={css.compact} aria-expanded={expanded} aria-controls={id} aria-label={expanded ? '收起唱片机' : '展开唱片机'}
      onClick={() => onExpandedChange(!expanded)}>
      <TrayMark /><span>CD</span><i aria-hidden="true" />
    </button>
    <section id={id} className={css.chassis} aria-label="唱片机托盘" hidden={!expanded}>
      <header className={css.header}>
        <div><strong>唱片机</strong><small>CD TRANSPORT</small></div>
        <div className={css.indicator} data-armed={dropState !== 'idle' || undefined}><i />{dropState === 'over' ? '可放入' : dropState === 'armed' ? '等待唱片' : hasDisc ? '已装入' : '空载'}</div>
      </header>
      <div ref={dropTargetRef} className={css.drawer} data-cd-drop-target="" data-drop-state={dropState} data-loaded={hasDisc || undefined}>
        <div className={css.well} aria-hidden="true">
          <i className={css.guide} /><i className={css.spindle} /><i className={css.spindleMark} />
          {hasDisc ? <div className={css.loadedDisc}>{loadedDisc}</div> : null}
        </div>
        <span className={css.windowReflection} aria-hidden="true" />
        <span className={css.sideDetail} aria-hidden="true" />
        <span className={css.trayLabel} role="status">{dropState === 'over' ? '松手放入' : dropState === 'armed' ? '拖到唱盘上方' : hasDisc ? '唱片已装入 · 试听尚未启用' : '等待放入唱片'}</span>
      </div>
      <footer className={css.controls}>
        <span className={css.controlLabel}>光学唱盘 <b>01</b></span>
        {hasDisc && onEject ? <button type="button" aria-label="退出唱片" className={css.eject} onClick={onEject}><TrayMark eject /></button> : null}
      </footer>
    </section>
  </aside>
}
