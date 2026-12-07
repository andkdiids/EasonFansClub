import { NextResponse } from 'next/server'
import { omitClinicDisplayBadges } from '@/lib/clinic-display'
import { clinicErrorResponse, clinicOk, clinicPublicHeaders } from '@/lib/clinic-api'
import { getPublicClinicRecordDetail, removeClinicRecord, editClinicRecord } from '@/lib/clinic-service'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { enforceApiRateLimit, requireRequestUser, resolveRequestAuth } from '@/lib/security'

type RouteContext = { params: Promise<{ recordId: string }> }

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET(_request: Request, context: RouteContext) {
  try {
    const { recordId } = await context.params
    const auth = await resolveRequestAuth(_request)
    if (auth.response) return auth.response
    const viewer = auth.user
    const limited = await enforceApiRateLimit(_request, viewer?.id, {
      endpoint: '/api/clinic/[recordId]:GET',
      ip: { limit: 240, windowSeconds: 60 },
      user: { limit: 120, windowSeconds: 60 },
    })
    if (limited) return limited
    const canManage = viewer ? await hasAdminPermission(viewer, 'clinic_manage') : false
    const record = await getPublicClinicRecordDetail(recordId, viewer?.id || null, { canManage, omitDisplayBadges: omitClinicDisplayBadges(_request) })
    if (!record) return NextResponse.json({ ok: false, code: 'RECORD_NOT_FOUND', message: '这份病历不存在。' }, { status: 404, headers: clinicPublicHeaders })
    return clinicOk({ record })
  } catch (error) {
    return clinicErrorResponse(error)
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  const guard = await requireRequestUser(_request)
  if (!guard.user) return guard.response
  const limited = await enforceApiRateLimit(_request, guard.user.id, {
    endpoint: '/api/clinic/[recordId]:DELETE',
    ip: { limit: 30, windowSeconds: 60 },
    user: { limit: 15, windowSeconds: 60 },
  })
  if (limited) return limited
  try {
    const { recordId } = await context.params
    const canManage = await hasAdminPermission(guard.user, 'clinic_manage')
    // A moderator may attach a short reason; it is stored in the audit row only.
    const body = await _request.json().catch(() => null) as { reason?: unknown } | null
    const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 200) : null
    const result = await removeClinicRecord(recordId, guard.user.id, canManage, { reason })
    return clinicOk({
      deleted: true,
      changed: result?.changed ?? false,
      alreadyDeleted: result?.alreadyDeleted ?? false,
      moderated: canManage,
    })
  } catch (error) {
    return clinicErrorResponse(error)
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const limited = await enforceApiRateLimit(request, guard.user.id, {
    endpoint: '/api/clinic/[recordId]:PATCH',
    ip: { limit: 40, windowSeconds: 60 },
    user: { limit: 20, windowSeconds: 60 },
  })
  if (limited) return limited
  try {
    const params = await context.params
    const body = await request.json().catch(() => null)
    return clinicOk(await editClinicRecord(params.recordId, guard.user.id, body?.content))
  } catch (error) {
    return clinicErrorResponse(error)
  }
}
