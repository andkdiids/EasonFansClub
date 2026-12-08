'use client'

import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { InlineMentionList, type InlineMentionCandidate } from '@/components/InlineMentionList'
import { FriendMentionPaint } from '@/components/FriendMentionPaint'
import { getFriendDisplayName, normalizeFriendRemark } from '@/lib/friend-display-name'
import { shouldSubmitCommentOnEnter } from '@/lib/comment-keyboard'
import { useIsDesktopMediaQuery } from '@/lib/use-desktop-media-query'
import { findInlineMention, type InlineMentionQuery } from '@/lib/inline-mention'

export type MentionDraft = {
  userId: string
  startIndex: number
  endIndex: number
  displayText: string
}

type MentionFriend = {
  id: string
  uid: number
  name: string
  nickname?: string
  friendRemark?: string | null
  displayName?: string | null
  avatarUrl: string | null
}

export function reconcileMentions(previous: string, next: string, mentions: MentionDraft[]) {
  let prefix = 0
  while (prefix < previous.length && prefix < next.length && previous[prefix] === next[prefix]) prefix += 1
  let suffix = 0
  while (
    suffix < previous.length - prefix
    && suffix < next.length - prefix
    && previous[previous.length - 1 - suffix] === next[next.length - 1 - suffix]
  ) suffix += 1
  const oldEditEnd = previous.length - suffix
  const delta = next.length - previous.length

  return mentions.flatMap((mention) => {
    const shifted = mention.startIndex >= oldEditEnd
      ? { ...mention, startIndex: mention.startIndex + delta, endIndex: mention.endIndex + delta }
      : mention.endIndex <= prefix
        ? mention
        : null
    if (!shifted || next.slice(shifted.startIndex, shifted.endIndex) !== shifted.displayText) return []
    return [shifted]
  })
}

export function FriendMentionInput({
  textareaRef,
  value,
  mentions,
  onChange,
  onMentionsChange,
  onSubmitShortcut,
  canSubmitShortcut = true,
  maxLength,
  rows = 5,
  placeholder = '写下你的回复，输入 @ 提及好友…',
  textareaClassName = 'w-full rounded-lg border border-sky-100 px-4 py-2 outline-none ring-brand-500/20 focus:ring-4',
  rootClassName = 'relative mt-3',
  onEscape,
}: Readonly<{
  textareaRef: RefObject<HTMLTextAreaElement | null>
  value: string
  mentions: MentionDraft[]
  onChange: (value: string) => void
  onMentionsChange: (mentions: MentionDraft[]) => void
  onSubmitShortcut: () => void
  canSubmitShortcut?: boolean
  maxLength?: number
  rows?: number
  placeholder?: string
  textareaClassName?: string
  rootClassName?: string
  onEscape?: () => void
}>) {
  const composingRef = useRef(false)
  const applyingMention = useRef(false)
  type MentionEdit = { before: string; after: string; beforeMentions: MentionDraft[]; afterMentions: MentionDraft[]; beforeCaret: number; afterCaret: number }
  const mentionHistory = useRef<MentionEdit[]>([])
  const redoCandidate = useRef<MentionEdit | null>(null)
  const [trigger, setTrigger] = useState<InlineMentionQuery | null>(null)
  const [friends, setFriends] = useState<MentionFriend[]>([])
  const [loading, setLoading] = useState(false)
  const [searchError, setSearchError] = useState(false)
  const isDesktop = useIsDesktopMediaQuery()

  function closePicker() {
    setTrigger(null)
    setFriends([])
    setLoading(false)
  }

  function refreshTrigger(nextValue = value) {
    if (composingRef.current) return
    const input = textareaRef.current
    const next = input && document.activeElement === input && input.selectionStart === input.selectionEnd
      ? findInlineMention(nextValue, input.selectionStart, nextValue === value ? mentions : reconcileMentions(value, nextValue, mentions))
      : null
    if (!next) {
      closePicker()
      return
    }
    if (trigger?.start === next.start && trigger.end === next.end && trigger.query === next.query) return
    setFriends([])
    setLoading(true)
    setSearchError(false)
    setTrigger(next)
  }

  useEffect(() => {
    if (!trigger) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setLoading(true)
      try {
        const response = await fetch(`/api/friends/mentions?q=${encodeURIComponent(trigger.query)}`, {
          cache: 'no-store',
          signal: controller.signal,
        })
        const data = await response.json().catch(() => ({}))
        if (controller.signal.aborted) return
        if (!response.ok) throw new Error()
        setFriends(response.ok && Array.isArray(data.friends) ? data.friends : [])
      } catch {
        if (!controller.signal.aborted) { setFriends([]); setSearchError(true) }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }, 120)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [trigger])

  useEffect(() => {
    const updateRemark = (event: Event) => {
      const detail = (event as CustomEvent<{ targetUserId?: string; remark?: string | null }>).detail
      if (!detail?.targetUserId) return
      const friendRemark = normalizeFriendRemark(detail.remark)
      setFriends((current) => current.map((friend) => friend.id === detail.targetUserId
        ? {
            ...friend,
            friendRemark,
            displayName: getFriendDisplayName({ nickname: friend.nickname || friend.name, friendRemark, isFriendContext: true }),
            name: getFriendDisplayName({ nickname: friend.nickname || friend.name, friendRemark, isFriendContext: true }),
          }
        : friend))
    }
    window.addEventListener('friend-remark:updated', updateRemark)
    return () => window.removeEventListener('friend-remark:updated', updateRemark)
  }, [])

  function selectFriend(friend: InlineMentionCandidate) {
    if (!trigger) return
    const name = friend.displayName
    const displayText = `@${name}`
    const nextValue = `${value.slice(0, trigger.start)}${displayText} ${value.slice(trigger.end)}`
    if (maxLength && nextValue.length > maxLength) return
    const nextMention = {
      userId: friend.id,
      startIndex: trigger.start,
      endIndex: trigger.start + displayText.length,
      displayText,
    }
    const kept = mentions.filter((mention) =>
      mention.endIndex <= trigger.start || mention.startIndex >= trigger.end,
    )
    const delta = displayText.length + 1 - (trigger.end - trigger.start)
    const shifted = kept.map((mention) => mention.startIndex >= trigger.end
      ? { ...mention, startIndex: mention.startIndex + delta, endIndex: mention.endIndex + delta }
      : mention)
    const nextMentions = [...shifted, nextMention].sort((a, b) => a.startIndex - b.startIndex)
    redoCandidate.current = null
    mentionHistory.current = [...mentionHistory.current.slice(-19),
      { before: value, after: nextValue, beforeMentions: mentions, afterMentions: nextMentions, beforeCaret: trigger.end, afterCaret: nextMention.endIndex + 1 }]
    // A native edit allows Safari/Chromium to undo the insertion alongside ordinary typing.
    const element = textareaRef.current
    if (element) {
      element.focus({ preventScroll: true })
      element.setSelectionRange(trigger.start, trigger.end)
      applyingMention.current = true
      try { document.execCommand('insertText', false, displayText + ' ') } catch { /* controlled value is the fallback */ }
      finally { applyingMention.current = false }
    }
    onChange(nextValue)
    onMentionsChange(nextMentions)
    closePicker()
    window.requestAnimationFrame(() => {
      const caret = nextMention.endIndex + 1
      textareaRef.current?.setSelectionRange(caret, caret)
    })
  }

  function restoreMentionEdit(undo: boolean) {
    const edit = undo ? [...mentionHistory.current].reverse().find(entry => entry.after === value &&
      entry.afterMentions.length === mentions.length && entry.afterMentions.every((part, i) =>
        part.userId === mentions[i]?.userId && part.startIndex === mentions[i]?.startIndex))
      : redoCandidate.current?.before === value ? redoCandidate.current : null
    if (!edit) return false
    redoCandidate.current = undo ? edit : null
    onChange(undo ? edit.before : edit.after)
    onMentionsChange(undo ? edit.beforeMentions : edit.afterMentions)
    closePicker()
    window.requestAnimationFrame(() => {
      const position = undo ? edit.beforeCaret : edit.afterCaret
      textareaRef.current?.setSelectionRange(position, position)
    })
    return true
  }

  // Some WebKit/Chromium hosts group native insertText with the preceding typing.
  // Capture only exact mention transactions; leave ordinary text undo to the browser.
  useEffect(() => {
    const element = textareaRef.current
    if (!element) return
    const beforeInput = (event: InputEvent) => {
      if (!event.cancelable || applyingMention.current || composingRef.current) return
      const kind = event.inputType
      if ((kind === 'historyUndo' || kind === 'historyRedo') && restoreMentionEdit(kind === 'historyUndo')) event.preventDefault()
    }
    element.addEventListener('beforeinput', beforeInput)
    return () => element.removeEventListener('beforeinput', beforeInput)
  })

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (handleMentionHistoryShortcut(event)) return
    if (event.key === 'Escape') {
      if (trigger) {
        event.stopPropagation()
        event.preventDefault()
        closePicker()
      } else if (onEscape) {
        event.preventDefault()
        onEscape?.()
      }
      return
    }
    if (shouldSubmitCommentOnEnter(event, {
      isDesktop,
      canSubmit: canSubmitShortcut,
      suggestionOpen: Boolean(trigger),
      isComposing: composingRef.current,
    })) {
      event.preventDefault()
      onSubmitShortcut()
    }
  }

  function handleMentionHistoryShortcut(event: KeyboardEvent<HTMLTextAreaElement>) {
    const key = event.key.toLowerCase()
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.nativeEvent.isComposing || composingRef.current ||
      (key !== 'z' && key !== 'y') || !restoreMentionEdit(key === 'z' && !event.shiftKey)) return false
    event.preventDefault()
    return true
  }


  return (
    <div className={rootClassName}>
      {trigger ? (
        <InlineMentionList input={textareaRef} loading={loading} error={searchError} query={trigger.query}
          onPick={selectFriend} onDismiss={closePicker} candidates={friends.map(friend => ({
            ...friend, displayName: getFriendDisplayName({ nickname: friend.nickname || friend.name, friendRemark: friend.friendRemark, isFriendContext: true }),
          }))} />
      ) : null}
      <div className="relative">
      <textarea
        ref={textareaRef}
        value={value}
        maxLength={maxLength}
        onChange={(event) => {
          if (applyingMention.current) return
          const next = event.target.value
          const inputType = (event.nativeEvent as InputEvent).inputType
          const undo = inputType === 'historyUndo'
          const redo = inputType === 'historyRedo'
          const saved = undo ? [...mentionHistory.current].reverse().find(entry => entry.after === value && entry.before === next &&
            entry.afterMentions.length === mentions.length && entry.afterMentions.every((part, i) =>
              part.userId === mentions[i]?.userId && part.startIndex === mentions[i]?.startIndex))
            : redo && redoCandidate.current?.before === value && redoCandidate.current.after === next ? redoCandidate.current : null
          redoCandidate.current = undo && saved ? saved : null
          onMentionsChange(saved ? (undo ? saved.beforeMentions : saved.afterMentions) : reconcileMentions(value, next, mentions))
          onChange(next)
          if (undo || redo) closePicker()
          else refreshTrigger(next)
        }}
        onBlur={closePicker}
        onClick={() => refreshTrigger()}
        onSelect={() => refreshTrigger()}
        onKeyUp={(event) => {
          if (event.key.startsWith('Arrow')) refreshTrigger()
        }}
        onKeyDown={keyDown}
        onCompositionStart={() => { composingRef.current = true; closePicker() }}
        onCompositionEnd={(event) => {
          composingRef.current = false
          refreshTrigger(event.currentTarget.value)
        }}
        rows={rows}
        className={textareaClassName}
        placeholder={placeholder}
      />
      <FriendMentionPaint input={textareaRef} text={value} mentions={mentions} />
      </div>
    </div>
  )
}
