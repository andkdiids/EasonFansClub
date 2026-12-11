import { NextResponse } from 'next/server'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'
import { inspectShunPackAccount, readShunPackSettings, saveShunPackSettings, ShunPackPurchaseError } from '@/lib/shun-pack-purchase'
import { SHUN_PACK_CATALOG, SHUN_PACK_CODES, SHUN_PACK_EXCLUSIVE_ITEMS } from '@/lib/shun-pack-rules'

export const dynamic = 'force-dynamic'
const json = (value: unknown, status = 200) => NextResponse.json(value, { status, headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' } })

export async function GET(request: Request) {
  const guard = await requireAdmin('site_config_manage')
  if (!guard.user) return guard.response
  const uid = new URL(request.url).searchParams.get('uid')
  try {
    if (uid !== null) {
      const accounts = await requireAdmin('user_reward_manage')
      if (!accounts.user) return accounts.response
      if (!/^\d{1,10}$/.test(uid) || Number(uid) <= 0 || Number(uid) > 2_147_483_647) return json({ code: 'INVALID_UID' }, 400)
      const limit = await enforceApiRateLimit(request, guard.user.id, { endpoint: 'admin:shun-pack-audit',
        user: { limit: 20, windowSeconds: 60 }, ip: { limit: 80, windowSeconds: 60 } })
      if (limit) return limit
      const account = await inspectShunPackAccount(Number(uid))
      return account ? json({ account }) : json({ code: 'ACCOUNT_NOT_FOUND' }, 404)
    }
    return json({ ...await readShunPackSettings(), catalog: SHUN_PACK_CODES.map(code => ({
      code, name: SHUN_PACK_CATALOG[code].name, exclusive: Object.hasOwn(SHUN_PACK_EXCLUSIVE_ITEMS, code),
    })) })
  } catch {
    return json({ code: 'UNAVAILABLE' }, 503)
  }
}

export async function PUT(request: Request) {
  const origin = rejectInvalidRequestOrigin(request)
  if (origin) return origin
  const guard = await requireAdmin('site_config_manage')
  if (!guard.user) return guard.response
  const limit = await enforceApiRateLimit(request, guard.user.id, { endpoint: 'admin:shun-pack-settings',
    user: { limit: 10, windowSeconds: 60 }, ip: { limit: 40, windowSeconds: 60 } })
  if (limit) return limit
  const body = await request.json().catch(() => null)
  if (typeof body?.revision !== 'string') return json({ code: 'INVALID_REQUEST' }, 400)
  try {
    return json(await saveShunPackSettings(guard.user.id, body.settings, body.revision))
  } catch (error) {
    if (error instanceof ShunPackPurchaseError) return json({ code: error.code }, error.code === 'OFFER_CHANGED' ? 409 : 400)
    return json({ code: 'UNAVAILABLE' }, 503)
  }
}
