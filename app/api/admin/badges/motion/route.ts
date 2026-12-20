import { mkdtemp, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextResponse } from 'next/server'
import { changeOwnedBadgeGifJob, failReservedBadgeGif, queueStoredBadgeGif, reserveBadgeGifSource } from '@/lib/badge-gif-jobs'
import { requestBadgeGifGrant } from '@/lib/badge-gif-grant'
import { createBadgeGifWebStorage } from '@/lib/badge-gif-private-storage'
import { BadgeGifUploadError, spoolBadgeGifSource } from '@/lib/badge-gif-source-upload'
import { prisma } from '@/lib/prisma'
import { rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
let busy = false
const noStore = { 'Cache-Control': 'private, no-store' }
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const projection = { id: true, state: true, failureCode: true, sourceBytes: true, displayBytes: true,
  width: true, height: true, frameCount: true, durationCs: true, metBytesTarget: true, updatedAt: true, createdAt: true } as const
const disabled = () => new Response(null, { status: 404, headers: noStore })
const response = (code: string, status: number) => NextResponse.json({ code }, { status, headers: noStore })

export async function POST(request: Request) {
  if (process.env.BADGE_GIF_ADMIN_UPLOAD_ENABLED !== '1') return disabled()
  const invalid = rejectInvalidRequestOrigin(request)
  if (invalid) return invalid
  const guard = await requireAdmin('achievement_manage', request)
  if (!guard.user) return guard.response
  const storage = createBadgeGifWebStorage()
  if (busy) return NextResponse.json({ code: 'BADGE_GIF_UPLOAD_BUSY' }, { status: 503, headers: { ...noStore, 'Retry-After': '10' } })
  busy = true
  let dir: string | null = null
  let reserved: string | null = null
  let stored = false
  try {
    if (!(await requestBadgeGifGrant('web').catch(() => null))) return response('BADGE_GIF_STORAGE_UNAVAILABLE', 503)
    dir = await mkdtemp(join(tmpdir(), 'badge-gif-staging-'))
    const path = join(dir, 'source.gif')
    const source = await spoolBadgeGifSource(request, path)
    if (request.signal.aborted) return response('BADGE_GIF_UPLOAD_ABORTED', 408)
    const job = await reserveBadgeGifSource(guard.user.id, source.bytes)
    reserved = job.id
    await storage.storeSource(job.sourceKey, path, source.bytes)
    stored = true
    if (!(await queueStoredBadgeGif(job.id, guard.user.id, source.bytes, source.sha256))) {
      return NextResponse.json({ code: 'BADGE_GIF_QUEUE_UNCONFIRMED', assetId: job.id }, { status: 503, headers: noStore })
    }
    return NextResponse.json({ assetId: job.id, state: 'QUEUED' }, { status: 202, headers: noStore })
  } catch (error) {
    if (reserved && !stored) await failReservedBadgeGif(reserved, guard.user.id).catch(() => {})
    if (error instanceof BadgeGifUploadError) return response(error.code, error.status)
    if (request.signal.aborted || (error instanceof Error && error.name === 'AbortError')) return response('BADGE_GIF_UPLOAD_ABORTED', 408)
    return NextResponse.json({ code: 'BADGE_GIF_UPLOAD_UNCONFIRMED', assetId: reserved }, { status: 503, headers: noStore })
  } finally {
    if (dir) {
      await unlink(join(dir, 'source.gif')).catch(() => {})
      await rmdir(dir).catch(() => {})
    }
    busy = false
  }
}

export async function GET(request: Request) {
  if (process.env.BADGE_GIF_ADMIN_UPLOAD_ENABLED !== '1') return disabled()
  const guard = await requireAdmin('achievement_manage', request)
  if (!guard.user) return guard.response
  const search = new URL(request.url).searchParams
  const id = search.get('id')
  if (id !== null && (!uuid.test(id) || [...search].length !== 1)) return disabled()
  if (id !== null) {
    const job = await prisma.badgeGifAsset.findFirst({ where: { id, uploaderId: guard.user.id }, select: projection })
    return job ? NextResponse.json({ job }, { headers: noStore }) : disabled()
  }
  if ([...search].length) return disabled()
  const jobs = await prisma.badgeGifAsset.findMany({ where: { uploaderId: guard.user.id }, select: projection, take: 8,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
  return NextResponse.json({ jobs }, { headers: noStore })
}

export async function PATCH(request: Request) {
  if (process.env.BADGE_GIF_ADMIN_UPLOAD_ENABLED !== '1') return disabled()
  const invalid = rejectInvalidRequestOrigin(request)
  if (invalid) return invalid
  const guard = await requireAdmin('achievement_manage', request)
  if (!guard.user) return guard.response
  const search = new URL(request.url).searchParams
  const id = search.get('id'), action = search.get('action')
  if (!id || !uuid.test(id) || (action !== 'retry' && action !== 'cancel') || [...search].length !== 2 || request.body) {
    return response('BADGE_GIF_ACTION_INVALID', 400)
  }
  if (!(await changeOwnedBadgeGifJob(id, guard.user.id, action))) return response('BADGE_GIF_ACTION_UNAVAILABLE', 409)
  return new Response(null, { status: 204, headers: noStore })
}
