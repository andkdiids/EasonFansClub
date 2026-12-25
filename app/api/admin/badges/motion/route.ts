import { mkdtemp, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Prisma } from '@prisma/client'
import { isEmptyBadgeGifAttachBody } from '@/lib/badge-gif-attach-body'
import { NextResponse } from 'next/server'
import { changeOwnedBadgeGifJob, failReservedBadgeGif, queueStoredBadgeGif, reserveBadgeGifSource } from '@/lib/badge-gif-jobs'
import { createBadgeGifSourceDisk } from '@/lib/badge-gif-source-disk'
import { BadgeGifUploadError, spoolBadgeGifSource } from '@/lib/badge-gif-source-upload'
import { prisma } from '@/lib/prisma'
import { rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'
import { authorizeDynamicImageUpload, DynamicUploadBoundaryError } from '@/lib/dynamic-image-upload-boundary'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
let busy = false
const noStore = { 'Cache-Control': 'private, no-store' }
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const badgeIdPattern = /^[a-zA-Z0-9_-]{1,191}$/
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
  try{
    const auth=await authorizeDynamicImageUpload(guard.user,'badge',{format:'gif',animated:true})
    if(auth.decision.action==='deny')return response(auth.decision.code,403)
  }catch(error){if(error instanceof DynamicUploadBoundaryError)return response(error.code,error.status);return response('DYNAMIC_CONFIG_UNAVAILABLE',503)}
  const search = new URL(request.url).searchParams
  const badgeId = search.get('badgeId')
  if (!badgeId || !badgeIdPattern.test(badgeId) || [...search].length !== 1) return response('BADGE_GIF_ACTION_INVALID', 400)
  if (!(await prisma.badge.findUnique({ where: { id: badgeId }, select: { id: true } }))) return disabled()
  const storage = createBadgeGifSourceDisk()
  if (!storage) return response('BADGE_GIF_STORAGE_UNAVAILABLE', 503)
  if (busy) return NextResponse.json({ code: 'BADGE_GIF_UPLOAD_BUSY' }, { status: 503, headers: { ...noStore, 'Retry-After': '10' } })
  busy = true
  let dir: string | null = null
  let reserved: string | null = null
  let stored = false
  try {
    dir = await mkdtemp(join(tmpdir(), 'badge-gif-staging-'))
    const path = join(dir, 'source.gif')
    const source = await spoolBadgeGifSource(request, path)
    if (request.signal.aborted) return response('BADGE_GIF_UPLOAD_ABORTED', 408)
    const job = await reserveBadgeGifSource(guard.user.id, source.bytes, badgeId)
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
  const badgeId = search.get('badgeId')
  if (!badgeId || !badgeIdPattern.test(badgeId) || [...search].length !== (id === null ? 1 : 2) || (id !== null && !uuid.test(id))) return disabled()
  const candidate: Prisma.BadgeGifAssetWhereInput = { targetBadgeId: badgeId, uploaderId: guard.user.id,
    OR: [{ Badge: { is: null } }, { Badge: { is: { id: badgeId } } }] }
  if (id !== null) {
    const job = await prisma.badgeGifAsset.findFirst({ where: { id, OR: [candidate, { Badge: { is: { id: badgeId } } }] }, select: projection })
    return job ? NextResponse.json({ job }, { headers: noStore }) : disabled()
  }
  const latest = await prisma.badgeGifAsset.findFirst({ where: candidate, select: projection,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
  const job = latest ?? await prisma.badgeGifAsset.findFirst({ where: { Badge: { is: { id: badgeId } } }, select: projection })
  return NextResponse.json({ jobs: job ? [job] : [] }, { headers: noStore })
}

export async function PATCH(request: Request) {
  if (process.env.BADGE_GIF_ADMIN_UPLOAD_ENABLED !== '1') return disabled()
  const invalid = rejectInvalidRequestOrigin(request)
  if (invalid) return invalid
  const guard = await requireAdmin('achievement_manage', request)
  if (!guard.user) return guard.response
  const search = new URL(request.url).searchParams
  const id = search.get('id'), action = search.get('action')
  const badgeId = search.get('badgeId')
  if (!badgeId || !badgeIdPattern.test(badgeId) || !id || !uuid.test(id) || (action !== 'retry' && action !== 'cancel') ||
      [...search].length !== 3 || !(await isEmptyBadgeGifAttachBody(request))) {
    return response('BADGE_GIF_ACTION_INVALID', 400)
  }
  if (!(await changeOwnedBadgeGifJob(id, guard.user.id, action, badgeId))) return response('BADGE_GIF_ACTION_UNAVAILABLE', 409)
  return new Response(null, { status: 204, headers: noStore })
}
