'use client'

import type { MouseEvent as ReactMouseEvent } from 'react'
import { livePhotoBadgeAriaLabel, livePhotoBadgeText, type LivePhotoState } from '@/lib/live-photo-playback'

/**
 * The concentric-ring mark that Apple uses for a Live Photo. The camera glyph
 * it replaces read as "video" and was mistaken for a play button.
 */
export function LivePhotoIcon({ className = '' }: Readonly<{ className?: string }>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>
      {/* Outer ring is dotted so the mark stays legible at 12–14px. */}
      <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="1.4 2.2" strokeLinecap="round" opacity="0.85" />
      <circle cx="12" cy="12" r="5.8" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="12" cy="12" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  )
}

export type LivePhotoBadgeProps = Readonly<{
  state: LivePhotoState
  muted?: boolean
  onToggle: () => void
  className?: string
}>

/**
 * The single, explicit entry point for a clip.
 *
 * It is deliberately a labelled pill rather than a silent overlay: a live photo
 * has no other affordance on a still cover, and long press is no longer a
 * supported gesture anywhere in the product.
 */
export function LivePhotoBadge({ state, muted = true, onToggle, className = '' }: LivePhotoBadgeProps) {
  const label = livePhotoBadgeText(state, muted)
  const classes = `live-photo-badge is-${state}${className ? ` ${className}` : ''}`

  return (
    <button
      type="button"
      className={classes}
      aria-label={livePhotoBadgeAriaLabel(state, muted)}
      aria-pressed={state === 'playing'}
      data-live-photo-state={state}
      onClick={(event: ReactMouseEvent<HTMLButtonElement>) => {
        // The badge is often rendered inside a card link. Without
        // preventDefault the anchor still navigates even though React's
        // synthetic bubbling was stopped.
        event.preventDefault()
        event.stopPropagation()
        onToggle()
      }}
    >
      {state === 'starting'
        ? <span className="live-photo-badge-spinner" aria-hidden="true" />
        : <LivePhotoIcon />}
      <span>{label}</span>
      {state === 'idle' || state === 'failed' ? (
        // A play glyph, so the pill reads as "tap to play" and not as a label.
        <svg className="live-photo-badge-play" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
          <path d="M2.5 1.2 10.4 6l-7.9 4.8z" fill="currentColor" />
        </svg>
      ) : null}
    </button>
  )
}
