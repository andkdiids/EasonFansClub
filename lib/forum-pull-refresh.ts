type ForumPullRefreshOptions = {
  updateDistance: (distance: number) => void
  refresh: () => void
}

export const FORUM_PULL_REFRESH_THRESHOLD = 64

/** Only a downward touch that began at the top of this feed can own a refresh. */
export function bindForumPullRefresh(surface: HTMLElement, { updateDistance, refresh }: ForumPullRefreshOptions) {
  const doc = surface.ownerDocument
  const view = doc.defaultView
  const locked = () => doc.documentElement.hasAttribute('data-app-scroll-lock')
  let gesture: { id: number; x: number; y: number; claimed: boolean } | null = null
  let distance = 0

  const reset = () => {
    gesture = null
    if (distance) updateDistance(0)
    distance = 0
  }

  const start = (event: TouchEvent) => {
    reset()
    if (!view || view.scrollY > 0 || locked() || event.touches.length !== 1 || event.defaultPrevented) return
    const target = event.target as Element | null
    if (target?.closest?.('button, input, textarea, select, [contenteditable], [data-forum-no-pull]')) return
    const touch = event.touches[0]
    gesture = { id: touch.identifier, x: touch.clientX, y: touch.clientY, claimed: false }
  }

  const move = (event: TouchEvent) => {
    if (!gesture) return
    const touch = event.touches[0]
    if (locked() || event.defaultPrevented || event.touches.length !== 1 || touch?.identifier !== gesture.id) {
      reset()
      return
    }
    const dx = Math.abs(touch.clientX - gesture.x)
    const dy = touch.clientY - gesture.y
    if (!gesture.claimed) {
      if (dy < -8 || (dx > 8 && dx >= Math.abs(dy))) {
        reset()
        return
      }
      if (dy <= 8) return
      if (!view || view.scrollY > 0 || !event.cancelable) {
        reset()
        return
      }
      gesture.claimed = true
    }
    if (event.cancelable) event.preventDefault()
    const next = Math.max(0, Math.min(96, dy))
    if (distance !== next) updateDistance(next)
    distance = next
  }

  const finish = (event: TouchEvent) => {
    if (!gesture) return
    const { id, claimed } = gesture
    // The gesture already owned the top edge. A tiny browser scroll change at
    // release is not grounds to discard it; a real cancel or overlay lock is.
    const shouldRefresh = claimed && !locked() && distance >= FORUM_PULL_REFRESH_THRESHOLD &&
      Array.from(event.changedTouches).some(touch => touch.identifier === id)
    reset()
    if (shouldRefresh) refresh()
  }

  surface.addEventListener('touchstart', start, { passive: true })
  surface.addEventListener('touchmove', move, { passive: false })
  surface.addEventListener('touchend', finish, { passive: true })
  surface.addEventListener('touchcancel', reset, { passive: true })
  return () => {
    surface.removeEventListener('touchstart', start)
    surface.removeEventListener('touchmove', move)
    surface.removeEventListener('touchend', finish)
    surface.removeEventListener('touchcancel', reset)
  }
}
