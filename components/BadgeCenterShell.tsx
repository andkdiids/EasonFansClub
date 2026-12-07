'use client'

import type { ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { BadgeCenterTabs, type BadgeCenterTab } from './BadgeCenterTabs'

const TITLES = {
  all: ['勋章展览馆', '把每一份真实获得的荣誉，放进属于 E 院的陈列柜。'],
  tasks: ['勋章任务', '查看正在追踪的勋章及推荐挑战。'],
  review: ['年度回顾', '回看这一年留下的每一枚真实荣誉。'],
} as const

export function BadgeCenterShell({ children, scope }: { children: ReactNode; scope: string }) {
  const pathname = usePathname()
  const active: BadgeCenterTab = pathname === '/badges/tasks' ? 'tasks' : pathname === '/badges/year-in-review' ? 'review' : 'all'
  const [title, intro] = TITLES[active]
  return <main className="badge-center-page mx-auto w-full max-w-6xl space-y-5 px-3 py-5 sm:px-5 sm:py-8">
    <header className="badge-center-heading"><div><h1>{title}</h1><p>{intro}</p></div></header>
    <BadgeCenterTabs active={active} scope={scope} />
    {children}
  </main>
}
