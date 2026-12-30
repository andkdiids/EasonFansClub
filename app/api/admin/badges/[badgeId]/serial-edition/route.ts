import { NextResponse } from 'next/server'
import { rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'
import { BadgeServiceError } from '@/lib/badge-service'
import { assignHistoricalBadgeSerial, backfillBadgeSerialPage, BadgeEditionConfigError, exportBadgeSerials, listBadgeSerials, loadBadgeEdition, saveBadgeEdition, inspectBadgeSerialSlot, setBadgeSerialEnabled, manageBadgeSerial } from '@/lib/badge-serial-admin'

type Context = { params: Promise<{ badgeId: string }> }
export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'private, no-store, max-age=0' }

function errorResponse(error: unknown) {
  if (error instanceof BadgeEditionConfigError) return NextResponse.json({ message: error.message }, { status: 400, headers: noStore })
  if (error instanceof BadgeServiceError && error.code === 'BADGE_NOT_FOUND') return NextResponse.json({ message: '勋章不存在' }, { status: 404, headers: noStore })
  console.error('[badge-serial-admin]', error)
  return NextResponse.json({ message: '收藏编号请求失败，请重试' }, { status: 500, headers: noStore })
}

export async function GET(request: Request, ctx: Context) {
  const guard = await requireAdmin('achievement_manage')
  if (!guard.user) return guard.response
  const { badgeId } = await ctx.params
  const q = new URL(request.url).searchParams
  try {
    if (q.get('view') === 'slot') return NextResponse.json(await inspectBadgeSerialSlot(badgeId,Number(q.get('serial'))), {headers:noStore})
    if (q.get('view') === 'records') {
      const after = Number(q.get('after') || 0)
      if (!Number.isSafeInteger(after) || after < 0 || after > 0xffffffff) throw new BadgeEditionConfigError('编号分页无效')
      return NextResponse.json(await listBadgeSerials(badgeId, after, q.get('q') ?? ''), { headers: noStore })
    }
    const result = await loadBadgeEdition(badgeId)
    return result ? NextResponse.json(result, { headers: noStore }) : NextResponse.json({ message: '勋章不存在' }, { status: 404, headers: noStore })
  } catch (error) { return errorResponse(error) }
}

export async function PATCH(request: Request, ctx: Context) {
  const origin = rejectInvalidRequestOrigin(request)
  if (origin) return origin
  const guard = await requireAdmin('achievement_manage')
  if (!guard.user) return guard.response
  const { badgeId } = await ctx.params
  try {
    const body=await request.json().catch(()=>null)
    if(body?.action==='SET_ENABLED'&&typeof body.enabled==='boolean'&&typeof body.revision==='string'){
      const edition=await setBadgeSerialEnabled(badgeId,guard.user.id,body.enabled,body.revision)
      return NextResponse.json({ok:true,revision:edition.updatedAt.toISOString()}, {headers:noStore})
    }
    await saveBadgeEdition(badgeId, guard.user.id, body)
    return NextResponse.json({ ok: true }, { headers: noStore })
  } catch (error) { return errorResponse(error) }
}

export async function POST(request: Request, ctx: Context) {
  const origin = rejectInvalidRequestOrigin(request)
  if (origin) return origin
  const guard = await requireAdmin('achievement_manage')
  if (!guard.user) return guard.response
  const { badgeId } = await ctx.params
  const body = await request.json().catch(() => null)
  if (!body || body.confirmed !== true) return NextResponse.json({ message: '请确认本次操作' }, { status: 400, headers: noStore })
  try {
    if (['RECALL_NUMBER','CHANGE_NUMBER','SWAP_NUMBERS'].includes(body.action)) return NextResponse.json(await manageBadgeSerial(badgeId,guard.user.id,body),{headers:noStore})
    if (body.action === 'EXPORT') {
      return new Response(await exportBadgeSerials(badgeId, guard.user.id), {
        headers: { ...noStore, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="badge-serial-edition.csv"' },
      })
    }
    if (body.action === 'BACKFILL' && typeof body.revision === 'string') return NextResponse.json(
      await backfillBadgeSerialPage(badgeId, guard.user.id, body.revision), { headers: noStore },
    )
    if (body.action === 'ASSIGN_HISTORICAL' && typeof body.uid === 'number' && typeof body.serial === 'number') return NextResponse.json(
      await assignHistoricalBadgeSerial(badgeId, guard.user.id, body.uid, body.serial), { headers: noStore },
    )
    throw new BadgeEditionConfigError('收藏编号操作无效')
  } catch (error) { return errorResponse(error) }
}
