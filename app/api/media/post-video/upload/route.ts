import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, requireRequestUser } from '@/lib/security'
import { cancelOwnedVideoReservation, cancelOwnedVideoUpload, completeOwnedVideoUpload, initializeOwnedVideoUpload, listResumableVideoParts, permitOwnedVideoParts, reserveWebPostVideo } from '@/lib/web-post-video-repository'
import { getPrivatePostVideoStorage } from '@/lib/web-post-video-storage'
import { getActiveWebPostVideoPolicy, isWebPostVideoProcessorConfigured } from '@/lib/web-post-video-runtime'
import { signalWebPostVideoWork } from '@/lib/web-post-video-wake'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const ENDPOINT = '/api/media/post-video/upload'
const headers = {'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization'}
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const fail = (message: string, status: number) => NextResponse.json({message}, {status, headers})
const isInteger = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x)
const publicFields = {id: true, state: true, partBytes: true, partCount: true, expiresAt: true, durationMs: true, width: true, height: true, failureCode: true} as const

export async function GET(request: Request) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const key = new URL(request.url).searchParams.get('asset')
  if (key === null) {
    const policy = await getActiveWebPostVideoPolicy({userId: guard.user.id})
    const storage = policy?.enabled ? getPrivatePostVideoStorage() : null
    return NextResponse.json({enabled: Boolean(storage), maxBytes: policy?.maxBytes ?? null,
      maxDurationSeconds: policy?.maxDurationSeconds ?? null, maxCount: policy?.maxCount ?? null,
      mediaOrderEnabled: process.env.POST_COMPOSER_MEDIA_ORDER === '1'}, {headers})
  }
  if (!isWebPostVideoProcessorConfigured() || !idPattern.test(key)) return fail('找不到该视频', 404)
  const row = await prisma.webPostVideoAsset.findFirst({where: {id: key, ownerId: guard.user.id}, select: publicFields})
  if (!row) return fail('找不到该视频', 404)
  return NextResponse.json(row, {headers})
}

export async function POST(request: Request) {
  const invalidOrigin = rejectInvalidRequestOrigin(request)
  if (invalidOrigin) return invalidOrigin
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const throttle = await enforceApiRateLimit(request, guard.user.id, {
    endpoint: ENDPOINT, ip: {limit: 150, windowSeconds: 600}, user: {limit: 90, windowSeconds: 600},
  }, '上传操作过于频繁，请稍后重试')
  if (throttle) return throttle
  const policy = await getActiveWebPostVideoPolicy({userId: guard.user.id})
  const storage = policy?.enabled ? getPrivatePostVideoStorage() : null
  if (!policy?.enabled || !storage) return fail('暂未开放视频上传', 503)
  const reader = request.body?.getReader()
  if (!reader || !request.headers.get('content-type')?.startsWith('application/json')) return fail('上传参数不正确', 400)
  let data: Record<string, unknown>
  try {
    const decoder = new TextDecoder('utf-8', {fatal: true})
    let text = '', bytes = 0
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > 4_096) { await reader.cancel(); return fail('上传参数过大', 413) }
      text += decoder.decode(chunk.value, {stream: true})
    }
    const raw: unknown = JSON.parse(text + decoder.decode())
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('上传参数不正确', 400)
    data = raw as Record<string, unknown>
  } catch { return fail('上传参数不正确', 400) }
  const owner = guard.user.id
  try {
    if (data.action === 'reserve' && typeof data.requestId === 'string' && isInteger(data.bytes)) {
      const row = await reserveWebPostVideo(owner, {requestId: data.requestId, bytes: data.bytes}, policy)
      if (row.state !== 'INITIALIZING' && row.state !== 'UPLOADING') {
        return NextResponse.json({id: row.id, state: row.state}, {headers})
      }
      const ready = await initializeOwnedVideoUpload(row.id, owner, storage)
      return NextResponse.json({id: ready.id, state: ready.state, partBytes: ready.partBytes, partCount: ready.partCount, expiresAt: ready.expiresAt}, {headers})
    }
    if (data.action === 'cancel' && typeof data.requestId === 'string' && isInteger(data.bytes) && data.asset === undefined) {
      const state = await cancelOwnedVideoReservation(owner, {requestId: data.requestId, bytes: data.bytes}, policy)
      if (state === 'CLEANUP') void signalWebPostVideoWork()
      return NextResponse.json({state}, {headers})
    }
    if (typeof data.asset !== 'string' || !idPattern.test(data.asset)) return fail('上传参数不正确', 400)
    if (data.action === 'parts' && Array.isArray(data.numbers) && data.numbers.length > 0 && data.numbers.length <= 4 && data.numbers.every(isInteger)
        && new Set(data.numbers).size === data.numbers.length) {
      const parts = await permitOwnedVideoParts(data.asset, owner, data.numbers, policy, storage.location, storage.sign)
      return NextResponse.json({parts}, {headers})
    }
    if (data.action === 'resume') {
      const uploadedParts = await listResumableVideoParts(data.asset, owner, policy, storage)
      return NextResponse.json({uploadedParts}, {headers})
    }
    if (data.action === 'cancel') {
      const state = await cancelOwnedVideoUpload(data.asset, owner)
      if (state === 'CLEANUP') void signalWebPostVideoWork()
      return NextResponse.json({state}, {headers})
    }
    if (data.action === 'complete') {
      const trim = isInteger(data.startMs) && isInteger(data.endMs) ? {startMs: data.startMs, endMs: data.endMs}
        : data.startMs === null && data.endMs === null ? null : undefined
      if (trim === undefined) return fail('请选择有效的裁剪片段', 400)
      const coverTimeMs = data.coverTimeMs == null ? null : data.coverTimeMs
      if (coverTimeMs !== null && !isInteger(coverTimeMs)) return fail('\u8bf7\u9009\u62e9\u6709\u6548\u7684\u89c6\u9891\u5c01\u9762', 400)
      const state = await completeOwnedVideoUpload(data.asset, owner, trim, policy, storage, new Date(), coverTimeMs)
      if (state === 'QUEUED') void signalWebPostVideoWork()
      return NextResponse.json({state}, {headers})
    }
    return fail('上传参数不正确', 400)
  } catch (error) {
    const code = error instanceof Error ? error.message : ''
    if (code === 'video_unavailable' || code === 'video_owner_missing') return fail('找不到该视频', 404)
    if (code === 'resource_limit' || code === 'invalid_video_upload_size' || code === 'too_many_video_parts') return fail('视频大小超过限制', 413)
    if (code === 'upload_quota') return fail('还有视频正在上传或处理中，请稍后重试', 429)
    if (['video_not_ready_to_complete', 'video_initializing', 'video_upload_incomplete', 'video_request_conflict', 'expired_video_reservation', 'video_cancel_conflict', 'invalid_video_storage_part'].includes(code)) return fail('视频尚未准备好，请重试', 409)
    if (['invalid_video_part_number', 'invalid_video_trim', 'invalid_video_cover_selection', 'invalid_video_upload'].includes(code)) return fail('上传参数不正确', 400)
    return fail('视频暂时无法上传，请稍后重试', 503)
  }
}
