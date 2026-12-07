import { NextResponse } from 'next/server'
import { omitClinicDisplayBadges } from '@/lib/clinic-display'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { clinicErrorResponse, clinicOk, clinicPublicHeaders, clinicSubmissionId } from '@/lib/clinic-api'
import { parseClinicIdentityMode } from '@/lib/clinic-config'
import { createClinicConsultation, getPublicClinicRecordDetail } from '@/lib/clinic-service'
import { enforceApiRateLimit, requireRequestUser, resolveRequestAuth, sanitizeText } from '@/lib/security'

type RouteContext = { params: Promise<{ recordId: string }> }

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET(_request: Request, context: RouteContext) {
  let recordId = ''
  try {
    ({ recordId } = await context.params)
    const auth = await resolveRequestAuth(_request)
    if (auth.response) return auth.response
    const viewer = auth.user
    const limited = await enforceApiRateLimit(_request, viewer?.id, {
      endpoint: '/api/clinic/[recordId]/consultations:GET',
      ip: { limit: 240, windowSeconds: 60 },
      user: { limit: 120, windowSeconds: 60 },
    })
    if (limited) return limited
    const canManage = viewer ? await hasAdminPermission(viewer, 'clinic_manage') : false
    const record = await getPublicClinicRecordDetail(recordId, viewer?.id || null, { canManage, omitDisplayBadges: omitClinicDisplayBadges(_request) })
    if (!record) return NextResponse.json({ ok: false, code: 'RECORD_NOT_FOUND', message: '这份病历不存在。' }, { status: 404, headers: clinicPublicHeaders })
    if ('unavailable' in record) return clinicOk({ consultations: [] })
    return clinicOk({ consultations: record.consultations })
  } catch (error) {
    return clinicErrorResponse(error, { action: 'clinic.consultation.list', recordId })
  }
}

export async function POST(request: Request, context: RouteContext) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const limited = await enforceApiRateLimit(request, guard.user.id, {
    endpoint: '/api/clinic/[recordId]/consultations:POST',
    ip: { limit: 60, windowSeconds: 60 },
    user: { limit: 20, windowSeconds: 60 },
  })
  if (limited) return limited
  let recordId = ''
  let body: { content?: unknown; identityMode?: unknown; parentId?: unknown } | null = null
  try {
    ({ recordId } = await context.params)
    body = await request.json().catch(() => null) as { content?: unknown; identityMode?: unknown; parentId?: unknown } | null
    const created = await createClinicConsultation({
      authorId: guard.user.id,
      submissionId: clinicSubmissionId(request, guard.user.id, 'consultation:' + recordId),
      recordId,
      content: body?.content,
      identityMode: parseClinicIdentityMode(body?.identityMode),
      parentId: sanitizeText(body?.parentId, 80) || null,
    })
    const record = await getPublicClinicRecordDetail(recordId, guard.user.id, {
      canManage: await hasAdminPermission(guard.user, 'clinic_manage'),
      omitDisplayBadges: omitClinicDisplayBadges(request),
    })
    return clinicOk({ consultationId: created.id, record }, 201)
  } catch (error) {
    return clinicErrorResponse(error, {
      action: 'clinic.consultation.create',
      recordId,
      userId: guard.user.id,
      anonymous: body?.identityMode === 'ANONYMOUS',
      contentLength: typeof body?.content === 'string' ? body.content.length : 0,
    })
  }
}
