import { listMyShunChallenges } from '@/lib/shun-challenge-history'
import { listShunDefenseLetters, readShunDefenseLetter } from '@/lib/shun-defense-letters'
import { NextResponse } from 'next/server'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, requireRequestUser } from '@/lib/security'
import { getShunPackOffer, listShunPackReceipts, purchaseShunPack, ShunPackPurchaseError } from '@/lib/shun-pack-purchase'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' }
function json(body: unknown, status = 200) { return NextResponse.json(body, { status, headers }) }

export async function GET(request: Request) {
  const { user, response } = await requireRequestUser(request)
  if (!user) return response
  try {
    const query = new URL(request.url).searchParams
    if (query.get('view') === 'challenge-history') {
      const history = await listMyShunChallenges(user.id, query.get('cursor') ?? undefined)
      return history ? json(history) : json({ code: 'NOT_FOUND' }, 404)
    }
    if (query.get('view') === 'defense-letter') {
      const letter = await readShunDefenseLetter(user.id, query.get('id') ?? '')
      return letter ? json({ letter }) : json({ code: 'NOT_FOUND' }, 404)
    }
    if (query.get('view') === 'defense-history') {
      const letters = await listShunDefenseLetters(user.id, query.get('cursor') ?? undefined)
      return letters ? json(letters) : json({ code: 'NOT_FOUND' }, 404)
    }
    if (query.get('view') === 'history') {
      return json(await listShunPackReceipts(user.id, query.get('cursor') ?? undefined))
    }
    return json({ offer: await getShunPackOffer(user.id) })
  } catch (error) {
    if (error instanceof ShunPackPurchaseError && error.code === 'INVALID_REQUEST') {
      return json({ code: error.code }, 400)
    }
    return json({ code: 'UNAVAILABLE', message: '道具包暂不可用。' }, 503)
  }
}

export async function POST(request: Request) {
  const origin = rejectInvalidRequestOrigin(request)
  if (origin) return origin
  const { user, response } = await requireRequestUser(request)
  if (!user) return response
  const rate = await enforceApiRateLimit(request, user.id, {
    endpoint: 'shun-master:item-pack-purchase',
    user: { limit: 30, windowSeconds: 60 },
    ip: { limit: 120, windowSeconds: 60 },
  })
  if (rate) return rate
  const data: unknown = await request.json().catch(() => null)
  if (!data || typeof data !== 'object' || !('requestKey' in data) || !('revision' in data)
    || typeof data.requestKey !== 'string' || typeof data.revision !== 'string') {
    return json({ code: 'INVALID_REQUEST', message: '购买请求无效。' }, 400)
  }
  try {
    const purchase = await purchaseShunPack(user.id, data.requestKey, data.revision)
    return json({ purchase })
  } catch (error) {
    if (error instanceof ShunPackPurchaseError) {
      if (error.code === 'WEEKLY_LIMIT') return json({ code: error.code, message: '本周购买次数已用完。', quota: error.quota }, 409)
      if (error.code === 'INSUFFICIENT') return json({ code: error.code, message: '挂号费不足。' }, 409)
      if (error.code === 'OFFER_CHANGED') return json({ code: error.code, message: '道具包配置已更新，请重新确认。' }, 409)
      if (error.code === 'INVALID_REQUEST') return json({ code: error.code, message: '购买请求无效。' }, 400)
      return json({ code: error.code, message: '道具包暂未上架。' }, 409)
    }
    console.error('[shun-pack.purchase]', { errorName: error instanceof Error ? error.name : 'UNKNOWN' })
    return json({ code: 'TEMPORARY_FAILURE', message: '暂时无法确认购买结果，请重试。' }, 503)
  }
}
