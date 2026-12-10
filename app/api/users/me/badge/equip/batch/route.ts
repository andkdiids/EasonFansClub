import { revalidatePath, revalidateTag } from 'next/cache'
import { NextResponse } from 'next/server'
import { invalidateCurrentUserCache } from '@/lib/auth'
import { applyBatchBadgeEquipment, getBatchBadgeEquipmentSummary } from '@/lib/badge-service'
import { HOME_FEATURED_POSTS_CACHE_TAG } from '@/lib/home-data'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, requireRequestUser } from '@/lib/security'
import { formatUid } from '@/lib/uid'

export const dynamic = 'force-dynamic'
const responseHeaders = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  if (new URL(request.url).searchParams.get('ownerUid') !== String(guard.user.uid)) {
    return NextResponse.json({ message: '账号状态已变化，请刷新后重新操作。' }, { status: 409, headers: responseHeaders })
  }
  const limited = await enforceApiRateLimit(request, guard.user.id, {
    endpoint: 'users-me-badge-equipment-summary',
    ip: { limit: 24, windowSeconds: 60 }, user: { limit: 24, windowSeconds: 60 },
  }, '读取过于频繁，请稍后重试')
  if (limited) return limited
  try {
    return NextResponse.json({ summary: await getBatchBadgeEquipmentSummary(guard.user.id) }, { headers: responseHeaders })
  } catch {
    return NextResponse.json({ message: '暂时无法读取勋章，请重试' }, { status: 503, headers: responseHeaders })
  }
}

export async function POST(request: Request) {
  const invalidOrigin = rejectInvalidRequestOrigin(request)
  if (invalidOrigin) return invalidOrigin
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const limited = await enforceApiRateLimit(request, guard.user.id, {
    endpoint: 'users-me-badge-equipment-batch',
    ip: { limit: 8, windowSeconds: 60 }, user: { limit: 8, windowSeconds: 60 },
  }, '佩戴操作过于频繁，请稍后重试')
  if (limited) return limited
  const body = await request.json().catch(() => null) as { action?: unknown; expectedCount?: unknown; ownerUid?: unknown } | null
  if ((body?.action !== 'equip-all' && body?.action !== 'unequip-all') ||
    typeof body.expectedCount !== 'number' || !Number.isSafeInteger(body.expectedCount) || body.expectedCount < 1) {
    return NextResponse.json({ message: '请先确认本次佩戴操作' }, { status: 400, headers: responseHeaders })
  }
  if (body.ownerUid !== guard.user.uid) {
    return NextResponse.json({ message: '账号状态已变化，请刷新后重新操作。' }, { status: 409, headers: responseHeaders })
  }
  try {
    const result = await applyBatchBadgeEquipment(guard.user.id, body.action, body.expectedCount)
    if (result.countChanged) {
      return NextResponse.json({ ...result, message: '可操作的勋章数量有变化，请重新确认。' }, { status: 409, headers: responseHeaders })
    }
    if (result.applied) {
      // The transaction has committed. A cache error is not a write failure.
      try {
        invalidateCurrentUserCache(guard.user.id)
        revalidatePath('/profile')
        revalidatePath('/user/' + formatUid(guard.user.uid))
        revalidatePath('/user/' + formatUid(guard.user.uid) + '/badges')
        revalidateTag(HOME_FEATURED_POSTS_CACHE_TAG)
      } catch (error) { console.warn('[badge.batch.revalidate]', error) }
    }
    return NextResponse.json(result, { headers: responseHeaders })
  } catch {
    return NextResponse.json({ message: '勋章佩戴状态未更改，请重试。' }, { status: 503, headers: responseHeaders })
  }
}
