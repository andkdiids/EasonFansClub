import { isShunPackRuntimeReady } from '@/lib/shun-pack-runtime'
import { canServiceExistingShunPack } from '@/lib/shun-pack-service-attestation'
import { NextResponse } from 'next/server'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, requireRequestUser } from '@/lib/security'
import { prisma } from '@/lib/prisma'
import { getShunExclusiveChallenge, ShunExclusiveError } from '@/lib/shun-exclusive-challenge'
import { ShunChallengeStateError } from '@/lib/shun-challenge-state'
import { ShunItemInventoryError } from '@/lib/shun-item-inventory'
import { shunAdvanceExclusive, shunStartExclusive, ShunError } from '@/lib/shun-master'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const header = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' }
const idPattern = /^[a-zA-Z0-9_-]{1,100}$/
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: header })

function handle(error: unknown) {
  if (error instanceof ShunError) return json({ code: error.code, message: error.message }, error.status)
  if (error instanceof ShunExclusiveError) return json({ code: error.code },
    error.code === 'NOT_FOUND' ? 404 : error.code === 'INVALID' ? 400 : 409)
  if (error instanceof ShunItemInventoryError) return json({ code: error.code }, 409)
  if (error instanceof ShunChallengeStateError) return json({ code: error.code }, 409)
  console.error('[shun-exclusive.route]', { errorName: error instanceof Error ? error.name : 'UNKNOWN' })
  return json({ code: 'UNAVAILABLE' }, 503)
}

export async function GET(request: Request) {
  const { user, response } = await requireRequestUser(request)
  if (!user) return response
  if (!canServiceExistingShunPack()) return json({ code: 'DISABLED' }, 404)
  const id = new URL(request.url).searchParams.get('id')
  if (!id || !idPattern.test(id)) return json({ code: 'INVALID' }, 400)
  try {
    return json({ challenge: await getShunExclusiveChallenge(prisma, user.id, id) })
  } catch (error) {
    return handle(error)
  }
}

export async function POST(request: Request) {
  const origin = rejectInvalidRequestOrigin(request)
  if (origin) return origin
  const { user, response } = await requireRequestUser(request)
  if (!user) return response
  if (!canServiceExistingShunPack()) return json({ code: 'DISABLED' }, 404)
  const rate = await enforceApiRateLimit(request, user.id, {
    endpoint: 'shun-master:exclusive-challenge',
    user: { limit: 30, windowSeconds: 60 }, ip: { limit: 120, windowSeconds: 60 },
  })
  if (rate) return rate
  const body = await request.json().catch(() => null) as Record<string, unknown> | null
  if (!body) return json({ code: 'INVALID' }, 400)
  try {
    if (body.op === 'start' && typeof body.targetId === 'string' && idPattern.test(body.targetId)
      && (body.kind === 'TRUST' || body.kind === 'GUESS_AFFECTION') && typeof body.requestKey === 'string') {
      if (!isShunPackRuntimeReady()) return json({ code: 'DISABLED' }, 404)
      return json({ challenge: await shunStartExclusive(user.id, {
        targetId: body.targetId, kind: body.kind, choice: body.choice, requestKey: body.requestKey,
      }) })
    }
    if (body.op === 'choose' && typeof body.id === 'string' && idPattern.test(body.id)
      && (body.round === 1 || body.round === 2) && typeof body.choice === 'string') {
      return json({ challenge: await shunAdvanceExclusive(body.id, { viewerId: user.id, round: body.round, choice: body.choice }) })
    }
    return json({ code: 'INVALID' }, 400)
  } catch (error) {
    return handle(error)
  }
}
