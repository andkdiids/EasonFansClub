type ForumPullRefreshOptions = {
  updateDistance: (distance: number) => void
  refresh: () => void
}

/** A pull belongs to the feed that received it, never to a portaled panel. */
export function bindForumPullRefresh(surface: HTMLElement, { updateDistance, refresh }: ForumPullRefreshOptions) {
  const doc = surface.ownerDocument
  const view = doc.defaultView
  const blocked = () => !view || view.scrollY > 0 || doc.documentElement.hasAttribute('data-app-scroll-lock')
  let gesture: { id: number; startY: number } | null = null
  let distance = 0

  const reset = () => {
    gesture = null
    if (distance) updateDistance(0)
    distance = 0
  }

  const start = (event: TouchEvent) => {
    reset()
    if (blocked() || event.touches.length !== 1 || event.defaultPrevented) return
    const touch = event.touches[0]
    gesture = { id: touch.identifier, startY: touch.clientY }
  }
  const move = (event: TouchEvent) => {
    if (!gesture) return
    const touch = event.touches[0]
    if (blocked() || event.defaultPrevented || event.touches.length !== 1 || touch?.identifier !== gesture.id) {
      reset()
      return
    }
    const next = Math.max(0, Math.min(96, touch.clientY - gesture.startY))
    if (next > 8 && event.cancelable) event.preventDefault()
    if (distance !== next) updateDistance(next)
    distance = next
  }
  const finish = (event: TouchEvent) => {
    if (!gesture) return
    const shouldRefresh = !blocked() && !event.defaultPrevented && distance >= 64 &&
      Array.from(event.changedTouches).some(touch => touch.identifier === gesture?.id)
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
