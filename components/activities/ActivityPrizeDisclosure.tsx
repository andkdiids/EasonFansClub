'use client'

import { useEffect, useId, useState, type ReactNode } from 'react'

export function ActivityPrizeDisclosure({ count, children }: { count: number; children: ReactNode }) {
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const [interactive, setInteractive] = useState(false)
  useEffect(() => setInteractive(true), [])

  return <div className="mt-2">
    <button type="button" disabled={!interactive} aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(value => !value)}
      className="inline-flex min-h-10 items-center gap-2 text-sm font-semibold text-[var(--primary)] focus-visible:outline focus-visible:outline-2">
      {expanded ? '收起奖品' : `查看其余 ${count} 个奖项`}
      <span aria-hidden="true" className={expanded ? 'rotate-180 motion-safe:transition-transform' : 'motion-safe:transition-transform'}>⌄</span>
    </button>
    <div id={id} aria-hidden={!expanded} inert={!expanded}
      className={'grid motion-safe:transition-[grid-template-rows,opacity] motion-safe:duration-[240ms] ' + (expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  </div>
}
