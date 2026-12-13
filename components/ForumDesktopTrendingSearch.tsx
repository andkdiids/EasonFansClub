'use client'

import { useEffect, useRef, useState, type FocusEvent, type FormEvent } from 'react'
import styles from './ForumDesktopTrendingSearch.module.css'

type Topic = Readonly<{ id: string; name: string }>
type Props = Readonly<{
  topics: readonly Topic[]
  initialQuery?: string
  onSearch: (query: string) => void
  onTopicSearch: (topicId: string) => void
}>

const HOLD_MS = 5_000
const SLIDE_MS = 400
const MOTION_QUERY = '(prefers-reduced-motion: reduce)'

/** Desktop Xiaochenshu only. Keep input and rotation local, outside the feed render. */
export function ForumDesktopTrendingSearch({ topics, initialQuery = '', onSearch, onTopicSearch }: Props) {
  const distinct = Array.from(new Map(topics.filter(topic => topic.id && topic.name.trim()).map(topic => [topic.id, topic])).values()).slice(0, 3)
  return <DesktopSearch key={initialQuery} topics={distinct} initialQuery={initialQuery} onSearch={onSearch} onTopicSearch={onTopicSearch} />
}

function DesktopSearch({ topics, initialQuery = '', onSearch, onTopicSearch }: Props) {
  const [value, setValue] = useState(initialQuery)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [edited, setEdited] = useState(false)
  const [suspended, setSuspended] = useState(true)
  const [activeId, setActiveId] = useState<string | undefined>(topics[0]?.id)
  const [incomingId, setIncomingId] = useState<string>()
  const active = topics.find(topic => topic.id === activeId) ?? topics[0]
  const incoming = topics.find(topic => topic.id === incomingId)
  const frame = useRef<HTMLDivElement>(null)
  const leaving = useRef<HTMLSpanElement>(null)
  const entering = useRef<HTMLSpanElement>(null)
  const paused = useRef(true)
  const composing = useRef(false)
  const topicOrder = topics.map(topic => topic.id).join('\0')
  const nextId = topics.length > 1 ? topics[(topics.findIndex(topic => topic.id === active?.id) + 1) % topics.length]?.id : undefined
  const showTopic = Boolean(active && !value && !(focused && edited))
  paused.current = suspended || hovered || focused || Boolean(value)

  function visibleTopic() {
    if (!incoming || !frame.current || !leaving.current || !entering.current) return active
    const bounds = frame.current.getBoundingClientRect()
    const visibleHeight = (row: HTMLSpanElement) => {
      const item = row.getBoundingClientRect()
      return Math.max(0, Math.min(item.bottom, bounds.bottom) - Math.max(item.top, bounds.top))
    }
    return visibleHeight(entering.current) > visibleHeight(leaving.current) ? incoming : active
  }

  function stopSlide() {
    const visible = visibleTopic()
    if (visible && incoming) setActiveId(visible.id)
    setIncomingId(undefined)
  }

  useEffect(() => {
    const motion = window.matchMedia(MOTION_QUERY)
    const sync = () => {
      const blocked = document.visibilityState === 'hidden' || motion.matches
      if (blocked) {
        paused.current = true
        setIncomingId(undefined)
      }
      setSuspended(blocked)
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    motion.addEventListener('change', sync)
    return () => {
      document.removeEventListener('visibilitychange', sync)
      motion.removeEventListener('change', sync)
    }
  }, [])

  useEffect(() => {
    if (!nextId || suspended || hovered || focused || value || incomingId) return
    const timer = window.setTimeout(() => {
      if (!paused.current) setIncomingId(nextId)
    }, HOLD_MS)
    return () => window.clearTimeout(timer)
  }, [nextId, topicOrder, suspended, hovered, focused, value, incomingId])

  useEffect(() => {
    if (!incomingId) return
    if (suspended || hovered || focused || value) return
    const timer = window.setTimeout(() => {
      if (paused.current) return
      setActiveId(incomingId)
      setIncomingId(undefined)
    }, SLIDE_MS)
    return () => window.clearTimeout(timer)
  }, [incomingId, suspended, hovered, focused, value])

  const moving = Boolean(incoming && !suspended && !hovered && !focused && !value)

  function focusOut(event: FocusEvent<HTMLFormElement>) {
    if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget)) return
    setFocused(false)
    setEdited(false)
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (composing.current) return
    const keyword = value.trim()
    if (keyword) return onSearch(keyword)
    const topic = moving ? visibleTopic() : active
    if (topic) return onTopicSearch(topic.id)
    onSearch('')
  }

  return (
    <form
      className={styles.search}
      data-forum-desktop-search
      role="search"
      aria-label="搜索广场"
      onSubmit={submit}
      onMouseEnter={() => { paused.current = true; stopSlide(); setHovered(true) }}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => { paused.current = true; stopSlide(); setFocused(true) }}
      onBlur={focusOut}
    >
      <div className={styles.field}>
        <input
          className={styles.input}
          type="text"
          aria-label="搜索帖子"
          maxLength={100}
          value={value}
          placeholder={showTopic || (focused && edited) ? undefined : '搜索帖子'}
          enterKeyHint="search"
          onChange={event => {
            setEdited(true)
            setIncomingId(undefined)
            setValue(event.target.value)
          }}
          onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={() => { composing.current = false }}
          onKeyDown={event => {
            if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) {
              event.preventDefault()
            }
          }}
        />
        {showTopic && active ? (
          <div className={styles.hint} ref={frame} aria-hidden="true" data-desktop-topic-hint>
            <div className={moving ? styles.sliding : undefined} data-desktop-topic-slide={moving || undefined}>
              <span ref={leaving} className={styles.topic} data-desktop-topic-current>{active.name}</span>
              {moving && incoming ? <span ref={entering} className={styles.topic} data-desktop-topic-next>{incoming.name}</span> : null}
            </div>
          </div>
        ) : null}
      </div>
      <button type="submit" className={styles.submit} aria-label={!value.trim() && active ? '搜索话题：' + active.name : '执行搜索'}>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8">
          <circle cx="11" cy="11" r="6" />
          <path d="m16 16 4 4" strokeLinecap="round" />
        </svg>
      </button>
    </form>
  )
}
