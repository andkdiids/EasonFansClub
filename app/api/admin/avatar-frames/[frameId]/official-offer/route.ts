import { Prisma } from '@prisma/client'
import { after, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { lockSeriesFrame, SERIES_MANUAL_MODES } from '@/lib/avatar-frame-series'
import { ENTERTAINMENT_LEADERBOARDS } from '@/lib/entertainment-leaderboard-registry'
import { officialFrameDiagnosticsKey } from '@/lib/official-frame-job'
import { advanceOfficialFrameBackfill, OfficialFrameBackfillError, readOfficialFrameBackfill, startOfficialFrameBackfill } from '@/lib/official-frame-backfill'
import { OFFICIAL_FRAME_AUTO_SOURCE_LABEL, officialFrameOfferSchema } from '@/lib/official-frame-offer'
import { rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'

export const dynamic = 'force-dynamic'
type Context = { params: Promise<{ frameId: string }> }
const idPattern = /^[A-Za-z0-9_-]{1,191}$/
const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' }
const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers })

export async function GET(request: Request, { params }: Context) {
  const guard = await requireAdmin('avatar_frame_manage')
  if (!guard.user) return guard.response
  const { frameId } = await params
  if (!idPattern.test(frameId)) return reply({ code: 'NOT_FOUND' }, 404)
  const frame = await prisma.avatarFrame.findFirst({
    where: { id: frameId, MarketProduct: null }, select: { id: true, officialOffer: true },
  })
  if (!frame) return reply({ code: 'NOT_FOUND' }, 404)
  const query = new URL(request.url).searchParams
  if (query.get('backfill') === '1') return reply({ backfill: await readOfficialFrameBackfill(frameId) })
  const search = query.get('search')?.trim().slice(0, 80) || ''
  const parsed = officialFrameOfferSchema.safeParse(frame.officialOffer)
  const conditions = parsed.success ? parsed.data.conditions : []
  const badgeIds = conditions.flatMap(rule => rule.kind === 'BADGE' ? [rule.id] : [])
  const activityIds = conditions.flatMap(rule => rule.kind === 'ACTIVITY' ? [rule.id] : [])
  const annualIds = conditions.flatMap(rule => rule.kind === 'ANNUAL_MEMOIR_SHARE_APPROVED' ? [rule.id] : [])
  const [badges, activities, annualActivities, lastBatch, grantCount, lastGrant] = await Promise.all([
    prisma.badge.findMany({ where: { OR: [{ id: { in: badgeIds } }, {
      isEnabled: true, isActive: true, ...(search ? { name: { contains: search } } : {}),
    }] }, select: { id: true, name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 200 }),
    prisma.activity.findMany({ where: { status: 'PUBLISHED', ...(search ? { OR: [
      { id: { in: activityIds } }, { title: { contains: search } },
    ] } : {}) }, select: { id: true, title: true }, orderBy: [{ title: 'asc' }, { id: 'asc' }], take: 200 }),
    prisma.activity.findMany({ where: { status: 'PUBLISHED', type: 'TOPIC_ACTIVITY',
      annualMemoirConfig: { is: { enabled: true, publishedYear: { not: null } } },
      ...(search ? { OR: [{ id: { in: annualIds } }, { title: { contains: search } }] } : {}),
    }, select: { id: true, title: true, annualMemoirConfig: { select: { publishedYear: true, year: true } } },
    orderBy: [{ title: 'asc' }, { id: 'asc' }], take: 200 }),
    parsed.success && parsed.data.mode === 'CONDITIONAL_AUTO'
      ? prisma.siteSetting.findUnique({ where: { key: officialFrameDiagnosticsKey(frameId) }, select: { value: true } }) : null,
    parsed.success && parsed.data.mode === 'CONDITIONAL_AUTO'
      ? prisma.userAvatarFrame.count({ where: { avatarFrameId: frameId, sourceType: 'OFFICIAL', sourceLabel: OFFICIAL_FRAME_AUTO_SOURCE_LABEL } }) : null,
    parsed.success && parsed.data.mode === 'CONDITIONAL_AUTO'
      ? prisma.userAvatarFrame.findFirst({ where: { avatarFrameId: frameId, sourceType: 'OFFICIAL', sourceLabel: OFFICIAL_FRAME_AUTO_SOURCE_LABEL },
        select: { grantedAt: true }, orderBy: { grantedAt: 'desc' } }) : null,
  ])
  let recentScan = null
  try {
    if (lastBatch) {
      const batch = JSON.parse(lastBatch.value)
      if (typeof batch.checkedAt === 'string' && [batch.scanned, batch.eligible, batch.granted, batch.failures].every(Number.isSafeInteger)) {
        recentScan = { checkedAt: batch.checkedAt, scanned: batch.scanned, eligible: batch.eligible,
          granted: batch.granted, failures: batch.failures, failureCode: batch.failures ? 'BATCH_EVIDENCE_OR_GRANT_RETRY' : null }
      }
    }
  } catch { /* an unreadable old batch is not a verified count */ }

  const games = ENTERTAINMENT_LEADERBOARDS.map(game => ({
    id: game.source === 'want-listen' ? 'WANT_LISTEN_' + game.sourceMode
      : game.gameKey === 'LISTEN' ? 'GUESS_SONG' : game.gameKey,
    name: game.name,
  }))
  return reply({ offer: frame.officialOffer,
    diagnostics: grantCount === null ? null : { totalAutomaticGrants: grantCount, lastGrantedAt: lastGrant?.grantedAt ?? null, recentScan },
    options: {
    badges, activities: activities.map(({ id, title }) => ({ id, name: title })),
    annualActivities: annualActivities.filter(({ annualMemoirConfig: config }) => config && config.publishedYear === config.year).map(({ id, title }) => ({ id, name: title })), games,
  } })
}

export async function PATCH(request: Request, { params }: Context) {
  const origin = rejectInvalidRequestOrigin(request)
  if (origin) return origin
  const guard = await requireAdmin('avatar_frame_manage')
  if (!guard.user) return guard.response
  const { frameId } = await params
  if (!idPattern.test(frameId)) return reply({ code: 'NOT_FOUND' }, 404)
  const input = await request.json().catch(() => undefined)
  if (input === undefined) return reply({ code: 'INVALID_OFFER' }, 400)
  const parsed = input === null ? null : officialFrameOfferSchema.safeParse(input)
  if (parsed && !parsed.success) return reply({ code: 'INVALID_OFFER' }, 400)
  const data = parsed?.data ?? null
  const shareIds = [...new Set(data?.conditions.flatMap(rule => rule.kind === 'ANNUAL_MEMOIR_SHARE_APPROVED' ? [rule.id] : []) ?? [])]
  if (shareIds.length) {
    const targets = await prisma.activity.findMany({
      where: { id: { in: shareIds }, type: 'TOPIC_ACTIVITY', status: 'PUBLISHED', annualMemoirConfig: { is: { enabled: true, publishedYear: { not: null } } } },
      select: { annualMemoirConfig: { select: { publishedYear: true, year: true } } },
    })
    if (targets.length !== shareIds.length || targets.some(({ annualMemoirConfig: config }) => !config || config.publishedYear !== config.year))
      return reply({ code: 'INVALID_ANNUAL_SHARE_ACTIVITY' }, 400)
  }
  // Official distribution must never be added to a creator marketplace product.
  const result = await prisma.$transaction(async tx => {
    const membership = await lockSeriesFrame(tx, frameId)
    if (membership?.seriesId && data && !SERIES_MANUAL_MODES.includes(data.mode)) return null
    return tx.avatarFrame.updateMany({
      where: { id: frameId, MarketProduct: null },
      data: { officialOffer: data ?? Prisma.DbNull },
    })
  })
  if (result === null) return reply({ code: 'SERIES_MANUAL_ONLY' }, 409)
  return result.count ? reply({ offer: data }) : reply({ code: 'NOT_FOUND' }, 404)
}

export async function POST(request: Request, { params }: Context) {
  const origin = rejectInvalidRequestOrigin(request)
  if (origin) return origin
  const guard = await requireAdmin('avatar_frame_manage')
  if (!guard.user) return guard.response
  const { frameId } = await params
  if (!idPattern.test(frameId)) return reply({ code: 'NOT_FOUND' }, 404)
  const input = await request.json().catch(() => null)
  if (input?.action !== 'preview' && (input?.action !== 'confirm' ||
    typeof input.previewId !== 'string' || !/^[a-f0-9-]{36}$/.test(input.previewId)))
    return reply({ code: 'INVALID_BACKFILL_ACTION' }, 400)
  try {
    const backfill = await startOfficialFrameBackfill(frameId, guard.user.id,
      input.action === 'preview' ? { action: 'preview' } : { action: 'confirm', previewId: input.previewId })
    after(async () => {
      try { await advanceOfficialFrameBackfill(frameId) }
      catch { console.error('[official-frame.admin-backfill.advance-failed]') }
    })
    return reply({ backfill }, 202)
  } catch (error) {
    if (error instanceof OfficialFrameBackfillError) return reply({ code: error.code }, error.status)
    throw error
  }
}
