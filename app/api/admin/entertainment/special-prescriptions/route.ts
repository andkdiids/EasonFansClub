import { NextResponse } from 'next/server'
import { getSpecialPrescriptionDay, getSpecialPrescriptionStats, listSpecialPrescriptionDays } from '@/lib/special-prescription-admin'
import { deleteSpecialPrescription, saveSpecialPrescription, specialPrescriptionEnabled } from '@/lib/special-prescription'
import { prisma } from '@/lib/prisma'
import { readSpecialLyricTitle, searchSpecialLyricTitles } from '@/lib/special-prescription-lyric-library'
import { specialPrescriptionTitleWritesEnabled, SpecialPrescriptionError } from '@/lib/special-prescription-policy'
import { rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'

export const dynamic = 'force-dynamic'

const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' }
function failure(error: unknown) {
  if (error instanceof SpecialPrescriptionError) {
    return NextResponse.json({ ok: false, code: error.code }, { status: error.status, headers })
  }
  console.error('[special-prescription.admin]', error)
  return NextResponse.json({ ok: false, code: 'ADMIN_SERVICE_UNAVAILABLE' }, { status: 503, headers })
}
function success(data: unknown) {
  return NextResponse.json({ ok: true, data }, { headers })
}
function offset(p: URLSearchParams) {
  const value = Number(p.get('offset') || 0)
  return Number.isSafeInteger(value) && value >= 0 ? Math.min(value, 60_000) : 0
}

export async function GET(request: Request) {
  try {
    const guard = await requireAdmin('entertainment_manage')
    if (!guard.user) return guard.response
    const params = new URL(request.url).searchParams
    if (params.get('view') === 'songs') return success(await searchSpecialLyricTitles(prisma, params.get('q')?.trim().slice(0, 80) ?? '', offset(params)))
    if (params.get('view') === 'song-preview') {
      const key = params.get('titleKey')
      if (!key || key.length > 191) throw new SpecialPrescriptionError('INVALID_LYRIC_TITLES', 400)
      const pool = await readSpecialLyricTitle(prisma, key)
      return success({ excerpts: pool.excerpts.map((row) => row.text), source: pool.excerpts.length ? 'CONFIGURED' : 'NONE' })
    }
    if (params.get('view') === 'stats') return success(await getSpecialPrescriptionStats(params))
    if (params.has('dateKey')) return success(await getSpecialPrescriptionDay(params.get('dateKey')))
    return success({ ...await listSpecialPrescriptionDays(offset(params)), featureOn: specialPrescriptionEnabled(), titleWriteOn: specialPrescriptionTitleWritesEnabled() })
  } catch (error) { return failure(error) }
}

export async function PUT(request: Request) {
  if (rejectInvalidRequestOrigin(request)) return failure(new SpecialPrescriptionError('INVALID_ORIGIN', 403))
  try {
    const guard = await requireAdmin('entertainment_manage')
    if (!guard.user) return guard.response
    const input = await request.json().catch(() => null)
    return success({ day: await saveSpecialPrescription(input?.config, guard.user.id, input?.revision, undefined, input?.previousDate, true) })
  } catch (error) { return failure(error) }
}

export async function DELETE(request: Request) {
  if (rejectInvalidRequestOrigin(request)) return failure(new SpecialPrescriptionError('INVALID_ORIGIN', 403))
  try {
    const guard = await requireAdmin('entertainment_manage')
    if (!guard.user) return guard.response
    const input = await request.json().catch(() => null)
    await deleteSpecialPrescription(input?.dateKey, input?.revision, undefined, guard.user.id)
    return success(null)
  } catch (error) { return failure(error) }
}
