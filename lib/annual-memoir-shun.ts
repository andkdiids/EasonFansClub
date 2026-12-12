import type { Prisma } from '@prisma/client'
import { publicImageUrl } from '@/lib/images'

/**
 * 葡萄成熟时 · 顺大师年度篇章。
 *
 * 口径（累计实际发生额，而非净收益）：
 * - 只有真实成功结算的顺取才计入：ShunMasterRound 只在事务提交时创建，
 *   失败 / 取消 / 被拒绝的请求不会留下行。
 * - round.amount 是实际从对方扣除的本金（新碌卡补贴单列；旧记录仍按历史账面本金；任我顺、顺手牵羊、
 *   十面埋伏叠加后的结果，并被受害者余额截断），直接使用它。
 * - 最佳损友是一次真实的「反向顺取」，只记录为 ShunItemRoundEffect（REVENGE），
 *   不新增 round；这里把 actor/victim 互换后并入同一份流水。
 * - 抓捕追回 / 时光倒流是 recovered / RETRY_CAPTURE，不是新的顺取，不重复计数。
 * - 天使的礼物、任务奖励、管理员发放走道具流水，不产生 round，天然不计入。
 */
export const SHUN_MEMOIR_CHAPTER = '顺顺利利'

export type MemoirShunPeer = {
  key: string
  nickname: string
  avatarUrl: string | null
  count: number
  anonymous: boolean
}

export type ShunMemoirStats = {
  taken: number
  received: number
  mostStolenFrom: MemoirShunPeer | null
  mostStolenBy: MemoirShunPeer | null
  /** 查询失败时显式标记，绝不伪装成真实的 0。 */
  unavailable?: boolean
}

type Bucket = { count: number; amount: number; last: Date }
type Db = Pick<Prisma.TransactionClient, 'shunMasterRound' | 'shunItemRoundEffect' | 'user'>

function bump(buckets: Map<string, Bucket>, id: string, amount: number, at: Date) {
  const current = buckets.get(id)
  if (current) {
    current.count += 1
    current.amount += amount
    if (at.getTime() > current.last.getTime()) current.last = at
    return
  }
  buckets.set(id, { count: 1, amount, last: at })
}

/**
 * 稳定排序：次数降序 → 累计金额降序 → 最近一次成功顺取时间降序 → 用户唯一 ID。
 * 四次比较全部确定性，重复生成会得到同一位院友。
 */
function pickTop(buckets: Map<string, Bucket>) {
  let best: ({ id: string } & Bucket) | null = null
  for (const [id, value] of buckets) {
    if (!best) { best = { id, ...value }; continue }
    if (value.count !== best.count) { if (value.count > best.count) best = { id, ...value }; continue }
    if (value.amount !== best.amount) { if (value.amount > best.amount) best = { id, ...value }; continue }
    const time = value.last.getTime()
    if (time !== best.last.getTime()) { if (time > best.last.getTime()) best = { id, ...value }; continue }
    if (id < best.id) best = { id, ...value }
  }
  return best
}

export async function collectShunMemoir(db: Db, userId: string, start: Date, end: Date): Promise<ShunMemoirStats> {
  const range = { gte: start, lt: end }
  const [rounds, revenges] = await Promise.all([
    db.shunMasterRound.findMany({
      where: { createdAt: range, OR: [{ actorId: userId }, { victimId: userId }] },
      select: { actorId: true, victimId: true, amount: true, createdAt: true },
    }),
    db.shunItemRoundEffect.findMany({
      where: { code: 'REVENGE', createdAt: range, round: { OR: [{ actorId: userId }, { victimId: userId }] } },
      select: { amount: true, createdAt: true, round: { select: { actorId: true, victimId: true } } },
    }),
  ])
  const out = new Map<string, Bucket>()
  const incoming = new Map<string, Bucket>()
  let taken = 0
  let received = 0
  for (const round of rounds) {
    if (round.actorId === userId) {
      taken += round.amount
      bump(out, round.victimId, round.amount, round.createdAt)
    } else if (round.victimId === userId) {
      received += round.amount
      bump(incoming, round.actorId, round.amount, round.createdAt)
    }
  }
  for (const effect of revenges) {
    // 最佳损友：原受害者反击原顺取者，方向与 round 相反。
    const actorId = effect.round.victimId
    const victimId = effect.round.actorId
    if (actorId === userId) {
      taken += effect.amount
      bump(out, victimId, effect.amount, effect.createdAt)
    } else if (victimId === userId) {
      received += effect.amount
      bump(incoming, actorId, effect.amount, effect.createdAt)
    }
  }
  const topOut = pickTop(out)
  const topIn = pickTop(incoming)
  // 只查最终展示的两位院友：固定两次批量读取，不随顺取记录数量增长。
  const ids = [...new Set([topOut?.id, topIn?.id].filter((id): id is string => !!id))]
  const users = ids.length ? await db.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, nickname: true, avatarUrl: true, status: true, isDeleted: true, nicknameModerationStatus: true },
  }) : []
  const face = (id: string | undefined, count: number): MemoirShunPeer | null => {
    if (!id || !count) return null
    const user = users.find((row) => row.id === id)
    const visible = !!user && user.status === 'ACTIVE' && !user.isDeleted && user.nicknameModerationStatus === 'NORMAL'
    return visible
      ? { key: id, nickname: user.nickname.trim() || '一位院友', avatarUrl: publicImageUrl(user.avatarUrl), count, anonymous: false }
      : { key: id, nickname: '一位院友', avatarUrl: null, count, anonymous: true }
  }
  return {
    taken,
    received,
    mostStolenFrom: face(topOut?.id, topOut?.count ?? 0),
    mostStolenBy: face(topIn?.id, topIn?.count ?? 0),
  }
}
