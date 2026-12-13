'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ShunMasterLogo } from '@/components/ShunMasterLogo'
import { entertainmentGameCatalog, gameCategories, type GameCategoryFilter } from '@/lib/game-catalog'
import { GameHallCarousel } from './GameHallCarousel'
import hallStyles from './GameHallCarousel.module.css'
import { EntertainmentThemeSettings } from './EntertainmentThemeSettings'
import { GameGrid } from './GameGrid'
import { EntertainmentLeaderboardCenter } from './EntertainmentLeaderboardCenter'
import { ForgetLyricsSection } from './ForgetLyrics'

type LobbySummary = { weeklyBest: number | null; monthlyBest: number | null }
type HallMemory = { slug: string; scrollY: number; query: string; category: GameCategoryFilter }
type SummaryMemo = { key: string; data: LobbySummary | null; lastRead: number; pending?: Promise<LobbySummary> }
let summaryMemo: SummaryMemo | undefined
const HALL_STATE = 'ecfc:entertainment-hall:v1'

function readSummary(memo: SummaryMemo) {
  if (memo.pending) return memo.pending
  const request = fetch('/api/entertainment/guess-song/sessions', { cache: 'no-store' })
    .then(async (response) => {
      const payload = await response.json() as { ok?: boolean; data?: LobbySummary }
      if (!response.ok || !payload.ok || !payload.data) throw new Error('unavailable')
      memo.data = payload.data
      memo.lastRead = Date.now()
      return payload.data
    })
    .finally(() => { memo.pending = undefined })
  memo.pending = request
  return request
}

function readHallState(key: string) {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || 'null') as Partial<HallMemory> | null
    if (!value || typeof value.slug !== 'string') return null
    return {
      slug: value.slug,
      scrollY: typeof value.scrollY === 'number' && Number.isFinite(value.scrollY) ? Math.max(0, value.scrollY) : 0,
      query: typeof value.query === 'string' ? value.query.slice(0, 100) : '',
      category: value.category && gameCategories.includes(value.category) ? value.category : '全部' as const,
    }
  } catch {
    return null
  }
}

export function GameCenter({ todayDate, viewerId }: Readonly<{ todayDate: string; viewerId?: string }>) {
  const storageKey = HALL_STATE + ':' + (viewerId || 'fixture')
  const [category, setCategory] = useState<GameCategoryFilter>('全部')
  const [query, setQuery] = useState('')
  const [initialSlug, setInitialSlug] = useState<string | null>(null)
  const [summary, setSummary] = useState<LobbySummary | null>(null)
  const selected = useRef('listen')
  const setSelected = useCallback((slug: string) => { selected.current = slug }, [])

  useLayoutEffect(() => {
    const current = readHallState(storageKey)
    if (!current) return
    selected.current = current.slug
    setInitialSlug(current.slug)
    setCategory(current.category)
    setQuery(current.query)
    const frame = requestAnimationFrame(() => {
      if (current.scrollY > 0) window.scrollTo({ top: current.scrollY, behavior: 'instant' })
    })
    return () => cancelAnimationFrame(frame)
  }, [storageKey])

  useEffect(() => {
    if (summaryMemo?.key !== storageKey) summaryMemo = { key: storageKey, lastRead: 0, data: null }
    const memo = summaryMemo
    setSummary(memo.data)
    if (Date.now() - memo.lastRead < 45_000) return
    let live = true
    void readSummary(memo).then((data) => { if (live) setSummary(data) }).catch(() => {})
    return () => { live = false }
  }, [storageKey])

  function remember(slug: string) {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ slug, query, category, scrollY: window.scrollY }))
    } catch { /* Storage can be unavailable in private browsing. */ }
    if (summaryMemo?.key === storageKey) summaryMemo.lastRead = 0
  }

  const filteredGames = useMemo(() => {
    const keyword = query.trim().toLocaleLowerCase('zh-CN')
    return entertainmentGameCatalog.filter((game) => {
      const categoryMatches =
        category === '全部'
        || (category === '热门' && game.tags.includes('热门'))
        || (category === '最新' && game.isNew)
        || game.categories.includes(category as never)
      const queryMatches = !keyword || `${game.title} ${game.description} ${game.tags.join(' ')}`.toLocaleLowerCase('zh-CN').includes(keyword)
      return categoryMatches && queryMatches
    })
  }, [category, query])

  return (
  <main className="games-page games-center-background games-full-width" onClickCapture={(event) => {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (!(event.target instanceof Element)) return
    const href = event.target.closest('a')?.getAttribute('href')
    if (href?.startsWith('/games/') || href === '/shun-master') remember(selected.current)
  }}>
    <div className="games-page-inner">
      <header className="games-heading">
        <EntertainmentThemeSettings />
        <h1>娱乐天空</h1>
        <p>发现更多有趣的互动游戏</p>
      </header>
      <GameHallCarousel initialSlug={initialSlug} weeklyBest={summary?.weeklyBest ?? null} onSelect={setSelected} onEnter={remember} />
      <div className={hallStyles.shortcuts}>
      <section className={hallStyles.shortcut} aria-labelledby="shun-master-entry">
        <div><h2 id="shun-master-entry" className="flex items-center gap-2"><ShunMasterLogo />顺大师</h2>
          <p>顺手一牵，缘分随天。</p></div>
        <Link href="/shun-master" prefetch={false}>进入顺大师</Link>
      </section>
      <section className={hallStyles.shortcut} aria-labelledby="game-duel-entry-title">
        <div>
          <h2 id="game-duel-entry-title">1v1 对决</h2>
          <p>与好友实时抢答 30 题</p>
        </div>
        <Link href="/games/guess-song/duel" prefetch={false}>进入对决</Link>
      </section>
      </div>
      <ForgetLyricsSection />
      <section className="game-library" aria-labelledby="game-library-title">
        <div className="game-library-heading">
          <div>
            <h2 id="game-library-title">所有游戏</h2>
          </div>
          <label>
            <span className="sr-only">搜索游戏名称</span>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索游戏名称" />
          </label>
        </div>
        <div className="game-filter-tabs" role="tablist" aria-label="游戏分类">
          {gameCategories.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={category === item}
              onClick={() => setCategory(item)}
            >
              {item}
            </button>
          ))}
        </div>
        <GameGrid games={filteredGames} />
      </section>
      {/* <EntertainmentLeaderboardCenter /> remains the single leaderboard surface; todayDate is injected for the shared date input. */}
      <EntertainmentLeaderboardCenter todayDate={todayDate} />
    </div>
  </main>
)
}
