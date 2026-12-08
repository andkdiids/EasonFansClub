'use client'

import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { MentionDraft } from './FriendMentionInput'

const metrics = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'letterSpacing', 'wordSpacing',
  'lineHeight', 'textAlign', 'textIndent', 'textTransform', 'tabSize', 'direction', 'paddingTop', 'paddingRight',
  'paddingBottom', 'paddingLeft', 'whiteSpace', 'overflowWrap', 'wordBreak'] as const

// The native textarea retains the value, selection, keyboard and accessibility.
// Only a noninteractive paint layer colors committed user mentions.
export function FriendMentionPaint({ input, text, mentions }: {
  input: RefObject<HTMLTextAreaElement | null>; text: string; mentions: MentionDraft[]
}) {
  const clip = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const fragments = useMemo(() => {
    const out: Array<{ text: string; mention?: boolean }> = []
    let last = 0
    for (const mention of [...mentions].sort((a, b) => a.startIndex - b.startIndex)) {
      if (mention.startIndex < last || text.slice(mention.startIndex, mention.endIndex) !== mention.displayText) continue
      out.push({ text: text.slice(last, mention.startIndex) }, { text: mention.displayText, mention: true })
      last = mention.endIndex
    }
    out.push({ text: text.slice(last) + (text.endsWith('\n') ? '\u200B' : '') })
    return out
  }, [mentions, text])
  const painted = fragments.length > 1
  useLayoutEffect(() => {
    const textarea = input.current
    const overlay = clip.current
    const lines = content.current
    if (!textarea || !overlay || !lines || !painted) return
    const syncScroll = () => { lines.style.transform = 'translate(' + -textarea.scrollLeft + 'px,' + -textarea.scrollTop + 'px)' }
    const update = () => {
      const style = getComputedStyle(textarea)
      for (const key of metrics) lines.style[key] = style[key]
      overlay.style.left = textarea.offsetLeft + textarea.clientLeft + 'px'
      overlay.style.top = textarea.offsetTop + textarea.clientTop + 'px'
      overlay.style.width = textarea.clientWidth + 'px'
      overlay.style.height = textarea.clientHeight + 'px'
      overlay.style.color = style.color
      syncScroll()
    }
    update()
    setReady(true)
    textarea.dataset.mentionPaint = 'true'
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(textarea)
    const theme = new MutationObserver(update)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] })
    textarea.addEventListener('scroll', syncScroll, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      delete textarea.dataset.mentionPaint
      observer?.disconnect()
      theme.disconnect()
      textarea.removeEventListener('scroll', syncScroll)
      window.removeEventListener('resize', update)
    }
  }, [input, painted])
  if (!painted) return null
  return <div ref={clip} aria-hidden="true" className="pointer-events-none absolute select-none overflow-hidden" style={{ visibility: ready ? undefined : 'hidden' }}>
    <div ref={content} style={{ boxSizing: 'border-box', width: '100%' }}>
      {fragments.map(({ text, mention }, index) => <span key={index} style={mention ? { color: 'var(--brand-600, var(--primary))' } : undefined}>{text}</span>)}
    </div>
  </div>
}
