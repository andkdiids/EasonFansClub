import { NextResponse } from 'next/server'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, requireRequestUser } from '@/lib/security'
import { isShunHistoryRecordId } from '@/lib/shun-result'
import { shunTargetFriends, recentShunItemDrop, setShunItemPending, sendShunItemGift, shunItemBox, shunItemHistory, ShunError, shunAttempt, shunPermanentOptOut, shunRecords, shunStatus, applyShunExtraAttempt } from '@/lib/shun-master'
import { normalizeAttackCodes, SHUN_ATTACK_CODES, comboEffectLines } from '@/lib/shun-combo'
import { getShunPackOffer } from '@/lib/shun-pack-purchase'
import { RegistrationFeeHistoryQueryError } from '@/lib/registration-fee'
import { shunIncomingWebPage, shunOutgoingWebDay } from '@/lib/shun-web-records'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Context = { params: Promise<{ action: string }> }

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export async function GET(request: Request, { params }: Context) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const { action } = await params
  try {
    if (action === 'status' || action === 'config') {
      const includeLedger = action === 'status' && new URL(request.url).searchParams.get('view') === 'web-v5'
      const status = await shunStatus(guard.user.id, includeLedger)
      if (action === 'status') return json(status)
      const { enabled, attempts, victimCap, goldenMinutes } = status
      return json({ enabled, attempts, victimCap, goldenMinutes, maxAmount: 7 })
    }
    if (action === 'item-drop') {
      const limited = await enforceApiRateLimit(request, guard.user.id, {
        endpoint: 'shun-master:item-drop', user: { limit: 12, windowSeconds: 60 }, ip: { limit: 240, windowSeconds: 60 },
      })
      return limited ?? json(await recentShunItemDrop(guard.user.id))
    }
    if (action === 'target-friends') {
      const limited = await enforceApiRateLimit(request, guard.user.id, {
        endpoint: 'shun-master:target-friends', user: { limit: 20, windowSeconds: 60 }, ip: { limit: 120, windowSeconds: 60 },
      })
      if (limited) return limited
      const query = new URL(request.url).searchParams
      const q = (query.get('q') ?? '').trim().slice(0, 50)
      const cursor = query.get('cursor') ?? undefined
      const limitRaw = query.get('limit')
      const limit = limitRaw === null ? undefined : Number(limitRaw)
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 50)) return json({ message: '分页参数无效。' }, 400)
      if (cursor && !/^\d{1,6}$/.test(cursor)) return json({ message: '分页参数无效。' }, 400)
      const challenge = query.get('challenge')
      if (challenge && challenge !== 'GUESS_AFFECTION' && challenge !== 'TRUST') return json({ code: 'INVALID' }, 400)
      return json(await shunTargetFriends(guard.user.id, { q, cursor, limit, challenge: challenge === 'TRUST' || challenge === 'GUESS_AFFECTION' ? challenge : undefined }))
    }
    if (action === 'items') {
      const webPack = new URL(request.url).searchParams.get('view') === 'pack'
      const [box, packOffer] = await Promise.all([
        shunItemBox(guard.user.id, webPack),
        webPack ? getShunPackOffer(guard.user.id).catch(() => null) : null,
      ])
      if (!box.enabled) return json(box)
      const attackCombos = Array.from({ length: 2 ** SHUN_ATTACK_CODES.length }, (_, mask) => {
        const codes = SHUN_ATTACK_CODES.filter((_, index) => Boolean(mask & (1 << index)))
        return { codes, effects: comboEffectLines(codes) }
      })
      return json({ ...box, attackCombos, ...(webPack ? { packOffer } : {}) })
    }
    if (action === 'item-history') {
      const query = new URL(request.url).searchParams
      const filter = query.get('filter') || 'all'
      if (filter !== 'all' && filter !== 'acquired' && filter !== 'used' && filter !== 'gift') {
        return json({ message: '筛选条件无效。' }, 400)
      }
      const limitRaw = query.get('limit')
      const limit = limitRaw === null ? 20 : Number(limitRaw)
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) return json({ message: '分页参数无效。' }, 400)
      const cursor = query.get('cursor')
      if (cursor && !/^\d{1,16}_[a-z0-9]{1,40}$/.test(cursor)) return json({ message: '分页参数无效。' }, 400)
      const limited = await enforceApiRateLimit(request, guard.user.id, {
        endpoint: 'shun-master:item-history', user: { limit: 40, windowSeconds: 60 }, ip: { limit: 240, windowSeconds: 60 },
      })
      return limited ?? json(await shunItemHistory(guard.user.id, filter, cursor || undefined, limit))
    }
    if (action === 'record-pages') {
      const query = new URL(request.url).searchParams
      const side = query.get('side')
      const focus = query.get('record') || undefined
      if (focus && !isShunHistoryRecordId(focus)) return json({ message: '查询参数无效。' }, 400)
      const limited = await enforceApiRateLimit(request, guard.user.id, {
        endpoint: 'shun-master:record-pages', user: { limit: 70, windowSeconds: 60 }, ip: { limit: 360, windowSeconds: 60 },
      })
      if (limited) return limited
      if (side === 'out') {
        const day = query.get('day') || undefined
        if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) return json({ message: '请选择有效日期。' }, 400)
        const data = await shunOutgoingWebDay(guard.user.id, day, focus)
        return data ? json(data) : json({ message: '请选择有效日期。' }, 400)
      }
      const status = query.get('investigation') || 'uninvestigated'
      const page = query.get('page') || '1'
      if (side !== 'in' || !['uninvestigated', 'investigated'].includes(status) || !/^[1-9]\d{0,5}$/.test(page)) {
        return json({ message: '查询参数无效。' }, 400)
      }
      return json(await shunIncomingWebPage(guard.user.id, status === 'investigated' ? 'investigated' : 'uninvestigated', Number(page), focus))
    }
    if (action === 'records') {
      const query = new URL(request.url).searchParams
      const side = query.get('side')
      const cursor = query.get('cursor')
      const focus = query.get('record')
      if ((side !== 'in' && side !== 'out') || [cursor, focus].some((id) => id && !isShunHistoryRecordId(id))) {
        return json({ message: '查询参数无效。' }, 400)
      }
      const range = query.get('range') || 'all'
      if (range !== 'all' && range !== 'today' && range !== 'yesterday' && range !== 'week' && range !== 'date') {
        return json({ message: '日期范围无效。' }, 400)
      }
      const windowAt = cursor ? query.get('windowAt') : null
      const now = windowAt ? new Date(windowAt) : undefined
      if (now && (!Number.isFinite(now.getTime()) || now.getTime() > Date.now())) {
        return json({ message: '分页日期无效。' }, 400)
      }
      return json(await shunRecords(guard.user.id, side, cursor || undefined, focus || undefined,
        { range, dateKey: query.get('dateKey') || undefined, now }))
    }
    return json({ message: '未找到操作。' }, 404)
  } catch (error) { return handleShunError(error) }
}

export async function POST(request: Request, { params }: Context) {
  const origin = rejectInvalidRequestOrigin(request)
  if (origin) return origin
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const { action } = await params
  if (action !== 'attempt' && action !== 'opt-out' && action !== 'extra-attempt' && action !== 'gift' && action !== 'pending-item') return json({ message: '未找到操作。' }, 404)
  const limited = await enforceApiRateLimit(request, guard.user.id, {
    endpoint: 'shun-master:' + action, user: { limit: 18, windowSeconds: 60 }, ip: { limit: 120, windowSeconds: 60 },
  })
  if (limited) return limited
  // Irreversible: no body, no rejoin counterpart. Repeated calls are absorbed
  // by the idempotent service and always return the current durable state.
  if (action === 'opt-out') return json(await shunPermanentOptOut(guard.user.id))
  const body = await request.json().catch(() => null)
  try {
    if ((action === 'attempt' || action === 'extra-attempt' || action === 'gift' || action === 'pending-item') && typeof body?.requestId === 'string'
      && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(body.requestId)) {
      if (action === 'pending-item') {
        if ((body.code !== 'DOUBLE_AMOUNT' && body.code !== 'EXTRA_SUSPECT') || typeof body.cancel !== 'boolean') {
          return json({ message: '请求参数无效。' }, 400)
        }
        return json(await setShunItemPending(guard.user.id, body.code, body.requestId, body.cancel))
      }
      if (action === 'gift') {
        if (Object.keys(body).some((key) => key !== 'requestId')) return json({ message: '赠送不接受指定接收者。' }, 400)
        return json(await sendShunItemGift(guard.user.id, body.requestId))
      }
      if (action === 'extra-attempt') return json(await applyShunExtraAttempt(guard.user.id, body.requestId))
      // The take is settled here and now; the optional letter is a separate,
      // later decision (`POST /api/shun-master/round/<id>/letter`).
      if (body.friendId !== undefined && (typeof body.friendId !== 'string' || !/^[a-z0-9]{1,40}$/.test(body.friendId))) {
        return json({ message: '请求参数无效。' }, 400)
      }
      const hasItems = Object.prototype.hasOwnProperty.call(body, 'items')
      if (hasItems && !normalizeAttackCodes(body.items)) return json({ message: '道具组合无效，请重新选择。' }, 400)
      const result = await shunAttempt(guard.user.id, body.requestId, undefined, {
        friendId: body.friendId || undefined,
        items: hasItems ? body.items : undefined,
      })
      // Legacy clients expect a capturable transfer DTO on success. An
      // explicit, stable result prevents an ordinary letter from being offered.
      if ('outcome' in result && request.headers.get('x-ecfc-shun-outcome') !== 'v2') {
        return json({ code: 'DEFENDED', message: '对不起，谢谢！本次未顺取成功，反被顺走 ' + result.reflected + ' 挂号费。' }, 409)
      }
      return json(result)
    }
    return json({ message: '请求参数无效。' }, 400)
  } catch (error) { return handleShunError(error) }
}

function handleShunError(error: unknown) {
  if (error instanceof RegistrationFeeHistoryQueryError) return json({ message: '请选择有效日期。' }, 400)
  if (error instanceof ShunError) {
    // `details` is additive: existing clients keep reading `code` + `message`,
    // while the page can render the live window and the next opening instant
    // from the rejection itself even if its status snapshot is stale.
    return json({ code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) }, error.status)
  }
  return json({ message: '目前无法完成操作，请稍后重试。' }, 500)
}
