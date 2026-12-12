
type SwipeDirection = -1 | 0 | 1
type ForumSwipeEvents = {
  isBusy: () => boolean
  draw: (offset: number) => boolean
  settle: (direction: SwipeDirection) => void
}

const EDGE = 24
const INTENT = 9
const FLICK_SPEED = 0.5
const FLICK_DISTANCE = 28
const PAGE_FRACTION = 0.24
const INTERACTIVE = 'button,input,textarea,select,[contenteditable],video,audio,[data-gallery],[data-forum-no-swipe],[data-forum-no-pull]'
export const FORUM_SWIPE_MS = 210

/** Horizontal ownership starts only after intent is clear; vertical gestures
 * and browser edge gestures are never prevented. */
export function bindForumHorizontalSwipe(surface: HTMLElement, { isBusy, draw, settle }: ForumSwipeEvents) {
  const view = surface.ownerDocument.defaultView
  if (!view) return () => {}
  let gesture: { id: number; x: number; y: number; horizontal: boolean; painted: boolean; samples: Array<{ x: number; at: number }> } | null = null
  let suppressClick = false
  let clickTimer = 0
  const scrollLocked = () => surface.ownerDocument.documentElement.hasAttribute('data-app-scroll-lock')
  const clearClick = () => {
    suppressClick = false
    view.clearTimeout(clickTimer)
  }
  const cancel = () => {
    if (gesture?.painted) settle(0)
    gesture = null
  }
  const start = (event: TouchEvent) => {
    clearClick()
    if (event.touches.length !== 1) { cancel(); return }
    if (isBusy() || scrollLocked() || event.defaultPrevented) return
    const target = event.target as Element | null
    const point = event.touches[0]
    if (target?.closest?.(INTERACTIVE) || point.clientX <= EDGE || point.clientX >= view.innerWidth - EDGE) return
    gesture = { id: point.identifier, x: point.clientX, y: point.clientY, horizontal: false, painted: false, samples: [{ x: point.clientX, at: event.timeStamp }] }
  }
  const move = (event: TouchEvent) => {
    if (!gesture) return
    const touch = event.touches[0]
    if (event.touches.length !== 1 || touch?.identifier !== gesture.id || scrollLocked() || event.defaultPrevented || !event.cancelable) {
      cancel()
      return
    }
    const dx = touch.clientX - gesture.x, dy = touch.clientY - gesture.y
    if (!gesture.horizontal) {
      if (Math.abs(dx) < INTENT && Math.abs(dy) < INTENT) return
      if (Math.abs(dx) <= Math.abs(dy) * 1.35) { gesture = null; return }
      gesture.horizontal = true
    }
    event.preventDefault()
    gesture.samples = gesture.samples.filter(sample => event.timeStamp - sample.at <= 90)
    gesture.samples.push({ x: touch.clientX, at: event.timeStamp })
    gesture.painted = draw(dx)
  }
  const end = (event: TouchEvent) => {
    const previous = gesture
    gesture = null
    if (!previous) return
    const touch = Array.from(event.changedTouches).find(point => point.identifier === previous.id)
    if (!previous.horizontal || !touch || event.touches.length || scrollLocked()) {
      if (previous.painted) settle(0)
      return
    }
    if (event.cancelable) event.preventDefault()
    suppressClick = true
    clickTimer = view.setTimeout(clearClick, 240)
    const dx = touch.clientX - previous.x
    const first = previous.samples.find(sample => event.timeStamp - sample.at <= 90)
    const velocity = first ? (touch.clientX - first.x) / Math.max(1, event.timeStamp - first.at) : 0
    const width = surface.clientWidth
    const reachesPage = width > 0 && Math.abs(dx) >= width * PAGE_FRACTION
    const flicks = Math.abs(dx) >= FLICK_DISTANCE && Math.abs(velocity) >= FLICK_SPEED && Math.sign(dx) === Math.sign(velocity)
    if (previous.painted) settle(reachesPage || flicks ? dx < 0 ? 1 : -1 : 0)
  }
  const click = (event: MouseEvent) => {
    if (!suppressClick) return
    event.preventDefault()
    event.stopPropagation()
    clearClick()
  }
  surface.addEventListener('touchstart', start, { passive: true })
  surface.addEventListener('touchmove', move, { passive: false })
  surface.addEventListener('touchend', end, { passive: false })
  surface.addEventListener('touchcancel', cancel, { passive: true })
  surface.addEventListener('click', click, true)
  return () => {
    gesture = null
    clearClick()
    surface.removeEventListener('touchstart', start)
    surface.removeEventListener('touchmove', move)
    surface.removeEventListener('touchend', end)
    surface.removeEventListener('touchcancel', cancel)
    surface.removeEventListener('click', click, true)
  }
}
