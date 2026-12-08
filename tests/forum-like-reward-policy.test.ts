import assert from 'node:assert/strict'
import test from 'node:test'
import { createLikeIntentQueue, type LikeState } from '../lib/post-like-intent'
import { getForumDailyRewardPolicy } from '../lib/forum-daily-reward-policy'
import { getShanghaiDateKey } from '../lib/checkin'
import { getRewardRuleGroups } from '../lib/growth-tasks/registry'
import { getCompletedDailyTaskDayKeys, resolveTodayTaskProgress } from '../lib/growth-tasks/progress'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail })
  return { promise, resolve, reject }
}
const flush = async () => { await Promise.resolve(); await Promise.resolve() }

test('twenty distinct post queues do not block one another', async () => {
  const states: LikeState[] = []
  const requests: boolean[] = []
  const jobs = Array.from({ length: 20 }, (_, id) => {
    const task = deferred<LikeState>()
    const queue = createLikeIntentQueue({
      initial: { liked: false, count: id },
      render: state => { states[id] = state },
      submit: value => { requests.push(value); return task.promise },
    })
    return { task, done: queue.toggle() }
  })
  assert.deepEqual(requests, Array(20).fill(true))
  assert.ok(states.every(state => state.liked))
  for (const [id, job] of [...jobs.entries()].reverse()) job.task.resolve({ liked: true, count: id + 1 })
  await Promise.all(jobs.map(job => job.done))
  assert.deepEqual(states.map(value => value.count), Array.from({ length: 20 }, (_, i) => i + 1))
})

test('different intents on one post converge without rendering the older response', async () => {
  const first = deferred<LikeState>()
  const second = deferred<LikeState>()
  const requests: boolean[] = []
  const rendered: LikeState[] = []
  const queue = createLikeIntentQueue({
    initial: { liked: false, count: 8 }, render: state => rendered.push(state),
    submit: desired => { requests.push(desired); return (requests.length === 1 ? first : second).promise },
  })
  const done = queue.toggle()
  void queue.toggle()
  first.resolve({ liked: true, count: 9 })
  await flush()
  assert.equal(rendered.at(-1)?.liked, false)
  assert.deepEqual(requests, [true, false])
  second.resolve({ liked: false, count: 8 })
  await done
  assert.deepEqual(rendered.at(-1), { liked: false, count: 8 })
})

test('response loss reconciles a newer absolute intent; latest failure rolls back without reporting success', async () => {
  const first = deferred<LikeState>()
  const later = deferred<LikeState>()
  const requests: boolean[] = []
  let error: string | null = null
  let state = { liked: false, count: 1 }
  let settled = 0
  const queue = createLikeIntentQueue({
    initial: state, render: (row, _, message) => { state = row; error = message },
    submit: desired => { requests.push(desired); return (requests.length === 1 ? first : later).promise },
    settled: () => { settled++ },
  })
  const done = queue.toggle()
  void queue.toggle()
  first.reject(new Error('response lost'))
  await flush()
  assert.deepEqual(requests, [true, false])
  later.reject(new Error('retry later'))
  await done
  assert.deepEqual(state, { liked: false, count: 1 })
  assert.equal(error, 'retry later')
  assert.equal(settled, 0)
})

test('Beijing midnight switches shared caps without reinterpreting weekly history', () => {
  const before = getShanghaiDateKey(new Date('2026-12-09T15:59:59.999Z'))
  const after = getShanghaiDateKey(new Date('2026-12-09T16:00:00.000Z'))
  assert.deepEqual(getForumDailyRewardPolicy(before), { upgraded: false, commentReward: 1, commentCap: 10, likeReward: 1, likeCap: 5 })
  assert.deepEqual(getForumDailyRewardPolicy(after), { upgraded: true, commentReward: 2, commentCap: 10, likeReward: 1, likeCap: 10 })
  const rules = getRewardRuleGroups(after).flatMap(group => group.items)
  assert.equal(rules.find(rule => rule.code === 'DAILY_COMMENT')?.maxDailyAmount, 20)
  assert.equal(rules.find(rule => rule.code === 'POST_LIKE_ACTIVE')?.maxDailyAmount, 10)
  const counts = new Map([before, after].map(date => [date, new Map([
    ['POST_LIKE_ACTIVE', 5], ['CONTENT_SHARE_ACTIVE', 1], ['PUBLISH_POST_ACTIVE', 1],
  ])]))
  const facts = {
    checkinDateKeys: [before, after], prescriptionDateKeys: [before, after],
    commentRewardCountsByDate: new Map([[before, 10], [after, 10]]),
    gameCompletionCountsByDate: new Map([[before, 1], [after, 1]]),
    actionProgressCountsByDate: counts,
  }
  assert.deepEqual([...getCompletedDailyTaskDayKeys('2026-12-07', [], new Date('2026-12-10T15:00Z'), facts)], [before])
  const today = resolveTodayTaskProgress({ dateKey: after, completionRows: [], businessFacts: facts,
    actionProgress: [{ taskCode: 'POST_LIKE_ACTIVE', progress: 9, cap: 10, earned: 9 }] })
  assert.equal(today.tasks.find(task => task.code === 'POST_LIKE_ACTIVE')?.completed, false)
  assert.equal(today.tasks.find(task => task.code === 'POST_LIKE_ACTIVE')?.cap, 10)
})
