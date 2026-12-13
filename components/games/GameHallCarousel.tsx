'use client'

import Link from 'next/link'
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import styles from './GameHallCarousel.module.css'

const entries = [
  { slug: 'listen', title: '听听', subtitle: '旋律档案', description: '一小段旋律，猜中下一首歌。', href: '/games/guess-song', mechanics: '单人 · 四档难度' },
  { slug: 'duel', title: '听听 1v1', subtitle: '双轨对决', description: '和好友同场作答，看看谁更熟悉旋律。', href: '/games/guess-song/duel', mechanics: '双人 · 计分与抢答' },
  { slug: 'want', title: '想听', subtitle: '无线索音轨', description: '没有声音，从发行资料、专辑和创作线索找出歌名。', href: '/games/want-listen#mode-want-listen', mechanics: '单人 · 线索推理' },
  { slug: 'fragment', title: '粤语残片', subtitle: '遗落的一句', description: '填上粤语歌词中消失的那一段。', href: '/games/want-listen#mode-cantonese-fragment', mechanics: '单人 · 歌词填空' },
  { slug: 'false', title: '防不胜防', subtitle: '伪造曲目', description: '六个歌名里，找出唯一不存在的那一个。', href: '/games/want-listen#mode-false-title', mechanics: '单人 · 曲名辨伪' },
  { slug: 'undercover', title: '卧底巨星', subtitle: '暗号现场', description: '描述、投票，找出拿到不同词语的那个人。', href: '/games/undercover-star', mechanics: '3–4 人 · 房间推理' },
] as const

type GameEntry = typeof entries[number]
type Props = Readonly<{ initialSlug: string | null; weeklyBest: number | null; onSelect: (slug: string) => void; onEnter: (slug: string) => void }>
type Drag = { pointer: number; x: number; y: number; offset: number; started: boolean; lastX: number; lastTime: number; speed: number; reduced: boolean }

const motionReduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const clampIndex = (n: number) => Math.max(0, Math.min(entries.length - 1, n))

function Cover({ variant }: { variant: GameEntry['slug'] }) {
  const title = useId()
  return (
    <svg className={styles.art} viewBox="0 0 320 180" fill="none" role="img" aria-labelledby={title} focusable="false">
      <title id={title}>{entries.find((entry) => entry.slug === variant)?.subtitle}</title>
      {variant === 'listen' ? <>
        <rect x="48" y="43" width="224" height="101" rx="15" fill="currentColor" opacity=".18" />
        <rect x="55" y="49" width="210" height="90" rx="12" stroke="currentColor" strokeWidth="3" />
        <rect x="94" y="72" width="132" height="30" rx="15" stroke="currentColor" strokeWidth="2" />
        <circle cx="108" cy="87" r="13" stroke="currentColor" strokeWidth="3" />
        <circle cx="212" cy="87" r="13" stroke="currentColor" strokeWidth="3" />
        <path d="M121 87h78M104 131l8-15h96l8 15M155 116v14m10-14v14" stroke="currentColor" strokeWidth="2" />
      </> : variant === 'duel' ? <>
        <path d="M36 66h27l10-20 12 47 14-34 9 7h29M183 114h28l8-25 16 43 10-25 11 7h25" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        <path d="m175 43-37 49h28l-21 42 49-59h-31l12-32Z" fill="currentColor" />
        <path d="M38 113h92m61-47h90" stroke="currentColor" strokeWidth="2" opacity=".32" strokeDasharray="5 8" />
      </> : variant === 'want' ? <>
        <g transform="rotate(-10 142 88)"><rect x="75" y="35" width="115" height="112" rx="11" fill="currentColor" opacity=".2" /><rect x="75" y="35" width="115" height="112" rx="11" stroke="currentColor" strokeWidth="2" /><path d="M96 66h65m-65 17h46m-46 17h53m-53 17h29" stroke="currentColor" strokeWidth="3" strokeLinecap="round" opacity=".8" /></g>
        <circle cx="202" cy="101" r="33" fill="currentColor" fillOpacity=".19" stroke="currentColor" strokeWidth="4" /><path d="m226 124 32 26" stroke="currentColor" strokeWidth="9" strokeLinecap="round" />
      </> : variant === 'fragment' ? <>
        <path d="M57 39h178l29 29v74H57z" fill="currentColor" fillOpacity=".13" stroke="currentColor" strokeWidth="2" /><path d="M235 39v29h29M78 65h87m-87 52h111m11 0h27" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        <path d="M79 92h51m67 0h32" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /><rect x="138" y="79" width="51" height="25" rx="4" stroke="currentColor" strokeWidth="2" strokeDasharray="5 4" /><path d="M158 87c1-5 11-5 11 1 0 3-5 4-5 7m0 4h1" stroke="currentColor" strokeWidth="2" />
      </> : variant === 'false' ? <>
        <path d="M77 50h165v93H77zM66 37h165M57 53v82" stroke="currentColor" strokeWidth="2" opacity=".65" /><rect x="84" y="57" width="151" height="79" rx="6" fill="currentColor" opacity=".15" />
        <path d="M98 77h61m-61 20h48m-48 20h58" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /><circle cx="195" cy="96" r="24" stroke="currentColor" strokeWidth="3" /><path d="m185 86 20 20m0-20-20 20" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </> : <>
        <path d="M65 75q43-19 95 9-9 29-35 34-12 2-17-11-5 10-19 4-21-8-24-36Z" fill="currentColor" opacity=".44" />
        <path d="M161 69q43-33 95-13-2 35-25 45-13 6-20-7-6 14-21 11-20-4-29-36Z" fill="currentColor" fillOpacity=".22" stroke="currentColor" strokeWidth="3" />
        <path d="M181 75q9-7 19-1m22-4q9-8 19-3M82 86q8-5 17 1m25 0q9-3 17 4m-13 55 21-13m-53 7 15-13m59 13 19-16" stroke="currentColor" strokeWidth="3" strokeLinecap="round" opacity=".75" />
      </>}
    </svg>
  )
}

export function GameHallCarousel({ initialSlug, weeklyBest, onSelect, onEnter }: Props) {
  const id = useId()
  const rail = useRef<HTMLDivElement>(null)
  const cards = useRef<Array<HTMLButtonElement | null>>([])
  const drag = useRef<Drag | null>(null)
  const suppressClick = useRef(false)
  const frame = useRef(0)
  const activeRef = useRef(0)
  const [active, setActive] = useState(0)
  const chosen = entries[active]

  function synchronize(node: HTMLDivElement) {
    const center = node.scrollLeft + node.clientWidth / 2
    let nearest = 0
    let smallest = Number.POSITIVE_INFINITY
    for (let index = 0; index < cards.current.length; index += 1) {
      const card = cards.current[index]
      if (!card) continue
      const delta = card.offsetLeft + card.offsetWidth / 2 - center
      if (Math.abs(delta) < smallest) { smallest = Math.abs(delta); nearest = index }
      const fraction = Math.min(1, Math.abs(delta) / (card.offsetWidth * 1.4))
      card.style.setProperty('--distance', String(fraction))
      card.style.setProperty('--yaw', String(Math.sign(delta) * fraction * -12) + 'deg')
    }
    if (nearest !== activeRef.current) {
      activeRef.current = nearest
      setActive(nearest)
    }
  }

  function queueSync(node: HTMLDivElement) {
    if (frame.current) return
    frame.current = requestAnimationFrame(() => { frame.current = 0; synchronize(node) })
  }

  function scrollToCard(index: number, focus = false, instant = false) {
    const node = rail.current
    const card = cards.current[clampIndex(index)]
    if (!node || !card) return
    node.scrollTo({ left: card.offsetLeft + card.offsetWidth / 2 - node.clientWidth / 2, behavior: instant || motionReduced() ? 'instant' : 'smooth' })
    if (focus) card.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    const index = entries.findIndex((entry) => entry.slug === initialSlug)
    const node = rail.current
    const card = cards.current[Math.max(0, index)]
    if (!node || !card) return
    node.scrollTo({ left: card.offsetLeft + card.offsetWidth / 2 - node.clientWidth / 2, behavior: 'instant' })
    // The next native scroll event paints the carousel after restoring an entry.
  }, [initialSlug])

  useEffect(() => {
    const node = rail.current
    if (!node) return
    const observer = new ResizeObserver(() => queueSync(node))
    observer.observe(node)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame.current)
      frame.current = 0
    }
  }, [])

  useEffect(() => { onSelect(chosen.slug) }, [chosen.slug, onSelect])

  function press(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0) return
    suppressClick.current = false
    if (event.pointerType === 'touch') return
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, offset: event.currentTarget.scrollLeft, started: false, lastX: event.clientX, lastTime: event.timeStamp, speed: 0, reduced: motionReduced() }
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const state = drag.current
    const node = event.currentTarget
    if (!state || state.pointer !== event.pointerId) return
    const delta = event.clientX - state.x
    if (!state.started) {
      if (Math.abs(event.clientY - state.y) > 12 && Math.abs(delta) < 7) { drag.current = null; return }
      if (Math.abs(delta) < 7) return
      state.started = true
      node.dataset.dragging = 'true'
      node.setPointerCapture(event.pointerId)
      suppressClick.current = true
    }
    const now = event.timeStamp
    state.speed = (event.clientX - state.lastX) / Math.max(8, now - state.lastTime)
    state.lastX = event.clientX
    state.lastTime = now
    const limit = node.scrollWidth - node.clientWidth
    const attempted = state.offset - delta
    node.scrollLeft = attempted
    const outside = attempted < 0 ? -attempted : attempted > limit ? limit - attempted : 0
    node.style.setProperty('--overshoot', (state.reduced ? 0 : Math.sign(outside) * Math.min(26, Math.abs(outside) * .2)) + 'px')
    queueSync(node)
  }

  function release(event: PointerEvent<HTMLDivElement>, cancelled: boolean) {
    const state = drag.current
    if (!state || state.pointer !== event.pointerId) return
    drag.current = null
    const node = event.currentTarget
    if (!state.started) return
    const velocity = !cancelled && event.timeStamp - state.lastTime < 95 ? state.speed : 0
    const target = node.scrollLeft + node.clientWidth / 2 - (state.reduced ? 0 : Math.min(185, Math.max(-185, velocity * 130)))
    let next = activeRef.current
    let min = Number.POSITIVE_INFINITY
    cards.current.forEach((card, index) => {
      if (!card) return
      const distance = Math.abs(card.offsetLeft + card.offsetWidth / 2 - target)
      if (distance < min) { min = distance; next = index }
    })
    node.dataset.dragging = 'false'
    node.style.setProperty('--overshoot', '0px')
    scrollToCard(next)
  }

  function tilt(event: PointerEvent<HTMLButtonElement>) {
    if (event.pointerType !== 'mouse' || drag.current?.started || motionReduced()) return
    const node = event.currentTarget
    const rect = node.getBoundingClientRect()
    node.style.setProperty('--tilt-x', ((event.clientY - rect.top) / rect.height - .5) * -7 + 'deg')
    node.style.setProperty('--tilt-y', ((event.clientX - rect.left) / rect.width - .5) * 8 + 'deg')
  }

  return (
    <section className={styles.hall} data-game-tile={chosen.slug} aria-labelledby={id}>
      <div className={styles.heading}><p>GAME CENTER</p><h2 id={id}>选择游戏</h2></div>
      <div ref={rail} className={styles.rail} data-dragging="false" aria-label="游戏卡带" onScroll={(event) => queueSync(event.currentTarget)}
        onPointerDown={press} onPointerMove={move}
        onPointerUp={(event) => release(event, false)} onPointerCancel={(event) => release(event, true)}
        onLostPointerCapture={(event) => release(event, true)}
        onPointerLeave={() => { if (!drag.current?.started) drag.current = null }}
        onKeyDown={(event) => {
          const index = Number((event.target as HTMLElement).closest<HTMLButtonElement>('button[data-index]')?.dataset.index)
          const focusIndex = Number.isInteger(index) ? index : activeRef.current
          const next = event.key === 'ArrowRight' ? focusIndex + 1 : event.key === 'ArrowLeft' ? focusIndex - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? entries.length - 1 : null
          if (next === null) return
          event.preventDefault()
          scrollToCard(next, true)
        }}>
        {entries.map((entry, index) => <button key={entry.slug} type="button" data-index={index}
          ref={(node) => { cards.current[index] = node }}
          className={styles.tile} style={{ '--distance': index === 0 ? 0 : 1 } as CSSProperties} data-game-tile={entry.slug}
          aria-pressed={index === active} aria-label={entry.title} tabIndex={index === active ? 0 : -1}
          onPointerMove={tilt} onPointerLeave={(event) => {
            event.currentTarget.style.setProperty('--tilt-x', '0deg')
            event.currentTarget.style.setProperty('--tilt-y', '0deg')
          }}
          onClick={(event) => {
            if (suppressClick.current && event.detail !== 0) { suppressClick.current = false; return }
            scrollToCard(index)
          }}>
          <span className={styles.face}>
            <Cover variant={entry.slug} />
            <span className={styles.tileLabel}><span>{String(index + 1).padStart(2, '0')}</span>{entry.title}</span>
          </span>
        </button>)}
      </div>
      <div className={styles.footer}>
        <button type="button" className={styles.prev} aria-label="上一款游戏" disabled={active === 0} onClick={() => scrollToCard(active - 1)}>‹</button>
        <div className={styles.copy} key={chosen.slug}>
          <p>{chosen.mechanics}</p>
          <h3>{chosen.title}</h3>
          <p>{chosen.description}</p>
          {chosen.slug === 'listen' && weeklyBest !== null ? <p>本周最佳 · {weeklyBest.toLocaleString('zh-CN')} 分</p> : null}
        </div>
        <button type="button" className={styles.next} aria-label="下一款游戏" disabled={active === entries.length - 1} onClick={() => scrollToCard(active + 1)}>›</button>
        <Link className={styles.play} href={chosen.href} prefetch={false} onNavigate={() => onEnter(chosen.slug)}>打开游戏 <span aria-hidden="true">→</span></Link>
      </div>
    </section>
  )
}
