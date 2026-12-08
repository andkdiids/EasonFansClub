'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { InlineMentionList, type InlineMentionCandidate } from '@/components/InlineMentionList'
import { findInlineMention } from '@/lib/inline-mention'

function findEditorMention(editor: Editor) {
  if (editor.isDestroyed || !editor.isEditable || editor.view.composing) return null
  const { empty, $from } = editor.state.selection
  if (!empty || !$from.parent.isTextblock || !$from.parentOffset) return null
  const preceding = $from.parent.textBetween(0, $from.parentOffset, '', '\uFFFC')
  const offset = preceding.lastIndexOf('\uFFFC') + 1
  const text = preceding.slice(offset)
  const target = findInlineMention(text, text.length)
  if (!target) return null
  const base = $from.start() + offset
  return { start: base + target.start, end: base + target.end, query: target.query }
}

export function RichTextInlineMention({ editor }: { editor: Editor }) {
  const input = useRef<HTMLElement | null>(null)
  const [trigger, setTrigger] = useState<ReturnType<typeof findEditorMention>>(null)
  const [results, setResults] = useState<{ query: string; users: InlineMentionCandidate[]; error: boolean } | null>(null)
  const dismissed = useRef<string | null>(null)
  const composing = useRef(false)
  const key = (mention: NonNullable<ReturnType<typeof findEditorMention>>) => [mention.start, mention.end, mention.query].join(':')
  const close = useCallback(() => {
    const active = findEditorMention(editor)
    dismissed.current = active ? key(active) : null
    setTrigger(null)
  }, [editor])

  useEffect(() => {
    if (editor.isDestroyed) return
    const node = editor.view.dom
    input.current = node
    let frame = 0
    const refresh = () => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => {
        if (composing.current || document.activeElement !== node) { setTrigger(null); return }
        const active = findEditorMention(editor)
        if (!active) dismissed.current = null
        const next = active && dismissed.current !== key(active) ? active : null
        setTrigger(old => old && next && key(old) === key(next) ? old : next)
      })
    }
    const startComposition = () => { composing.current = true; setTrigger(null) }
    const endComposition = () => { composing.current = false; refresh() }
    const blur = () => setTrigger(null)
    editor.on('update', refresh).on('selectionUpdate', refresh).on('focus', refresh).on('blur', blur)
    node.addEventListener('compositionstart', startComposition)
    node.addEventListener('compositionend', endComposition)
    refresh()
    return () => {
      editor.off('update', refresh).off('selectionUpdate', refresh).off('focus', refresh).off('blur', blur)
      node.removeEventListener('compositionstart', startComposition)
      node.removeEventListener('compositionend', endComposition)
      window.cancelAnimationFrame(frame)
      input.current = null
    }
  }, [editor])

  const query = trigger?.query ?? null
  useEffect(() => {
    if (query === null) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        // A bare @ suggests mutual friends. Nonempty queries retain the preexisting post mention scope.
        const url = query ? '/api/users/mention-search?q=' + encodeURIComponent(query) : '/api/friends/mentions'
        const response = await fetch(url, { cache: 'no-store', signal: controller.signal })
        if (!response.ok) throw new Error()
        const data = await response.json()
        if (controller.signal.aborted) return
        const users: Array<InlineMentionCandidate & { name?: string }> = query ? data.users : data.friends
        setResults({ query, users: Array.isArray(users) ? users.slice(0, 15).map(row => ({
          ...row, displayName: row.displayName || row.name || '',
        })).filter(row => row.id && row.displayName) : [], error: false })
      } catch {
        if (!controller.signal.aborted) setResults({ query, users: [], error: true })
      }
    }, 200)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [query])

  if (!trigger) return null
  const current = results?.query === trigger.query ? results : null
  return <InlineMentionList input={input} query={trigger.query} candidates={current?.users ?? []}
    loading={!current} error={current?.error} onDismiss={close}
    getAnchor={() => {
      if (editor.isDestroyed || !input.current) return null
      const container = input.current.getBoundingClientRect()
      const caret = editor.view.coordsAtPos(editor.state.selection.from)
      return { left: container.left, right: container.right, top: caret.top, bottom: caret.bottom }
    }}
    onPick={user => {
      const fresh = findEditorMention(editor)
      if (!fresh || key(fresh) !== key(trigger)) return
      editor.chain().insertContentAt({ from: trigger.start, to: trigger.end }, [
        { type: 'userMention', attrs: { userId: user.id, uid: user.uid, displayName: user.displayName, available: true } },
        { type: 'text', text: ' ' },
      ]).run()
      input.current?.focus({ preventScroll: true })
      close()
    }} />
}
