import { getBeijingDateKey } from '@/lib/beijing-time'
import { isDeploymentDbMaintenanceHeld } from '@/lib/deployment-db-maintenance-hold'

const CHECK_MS = 30_000
const RETRY_MS = 5 * 60_000
type Outcome = { status: 'completed' | 'already_completed' | 'already_running' }

type Options = {
  run: (dateKey: string, shouldContinue: () => boolean) => Promise<Outcome>
  now: () => Date
  held: () => boolean
  onResult: (dateKey: string, status: string) => void
}

/** Process local scheduling; DailyJobExecution is the authoritative multi-process lease.
 *  A failed/held day is never remembered as complete. The worker starts immediately,
 *  checks Beijing day boundaries and retries failures without a request from a user. */
export function createBirthdayRewardSchedule(options: Options) {
  let stopped = false
  let current: Promise<void> | null = null
  let completedDate: string | undefined
  let attemptedDate: string | undefined
  let retryAt = 0
  function tick(): Promise<void> {
    if (stopped || options.held()) return Promise.resolve()
    if (current) return current
    const now = options.now()
    const date = getBeijingDateKey(now)
    if (completedDate === date || (attemptedDate === date && now.getTime() < retryAt)) return Promise.resolve()
    attemptedDate = date
    retryAt = now.getTime() + RETRY_MS
    current = (async () => {
      try {
        const result = await options.run(date, () => !stopped && !options.held())
        if (result.status === 'completed' || result.status === 'already_completed') completedDate = date
        options.onResult(date, result.status)
      } catch {
        options.onResult(date, 'failed')
      }
    })().finally(() => { current = null })
    return current
  }
  return {
    tick,
    async stop() { stopped = true; await current },
  }
}

export function startBirthdayRewardWorker() {
  // Explicitly disable only for controlled maintenance; never run in a Web page process.
  if (process.env.BIRTHDAY_REWARD_WORKER_ENABLED === '0') return async () => {}
  const schedule = createBirthdayRewardSchedule({
    now: () => new Date(), held: isDeploymentDbMaintenanceHeld,
    run: async (dateKey, shouldContinue) => {
      const { runDailyBirthdayRewards } = await import('@/lib/birthday')
      return runDailyBirthdayRewards(dateKey, shouldContinue)
    },
    onResult: (dateKey, status) => console.info('[birthday-rewards.worker]', { dateKey, status }),
  })
  const timer = setInterval(() => { void schedule.tick() }, CHECK_MS)
  timer.unref?.()
  void schedule.tick()
  return async () => { clearInterval(timer); await schedule.stop() }
}
