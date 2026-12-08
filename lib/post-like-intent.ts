export type LikeState = { liked: boolean; count: number }

type LikeIntentObserver = (value: LikeState, pending: boolean, error: string | null) => void

export function createLikeIntentQueue(input: {
  initial: LikeState
  submit: (desired: boolean) => Promise<LikeState>
  render: LikeIntentObserver
  settled?: (value: LikeState) => void
}) {
  let confirmed = input.initial
  let desired = confirmed.liked
  let pending = false
  let sequence = 0

  function render(error: string | null = null) {
    const count = Math.max(0, confirmed.count + Number(desired) - Number(confirmed.liked))
    input.render({ liked: desired, count }, pending, error)
  }

  async function drain() {
    if (pending) return
    pending = true
    let didCommit = false
    let mustReconcile = false
    render()
    while (mustReconcile || desired !== confirmed.liked) {
      const sent = sequence
      try {
        confirmed = await input.submit(desired)
        didCommit = true
        mustReconcile = false
        if (sent === sequence) desired = confirmed.liked
      } catch (error) {
        if (sent !== sequence) {
          // A response may have been lost after commit. Send the latest absolute
          // intent even when it matches the last confirmed state.
          mustReconcile = true
          continue
        }
        desired = confirmed.liked
        pending = false
        if (didCommit) input.settled?.(confirmed)
        render(error instanceof Error ? error.message : '点赞失败，请稍后重试')
        return
      }
      render()
    }
    pending = false
    if (didCommit) input.settled?.(confirmed)
    render()
  }

  return {
    toggle() {
      sequence++
      desired = !desired
      render()
      return drain()
    },
    sync(value: LikeState) {
      if (pending) return
      confirmed = value
      desired = value.liked
      render()
    },
  }
}
