import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'
import { ANYWHERE_DOOR_TARGET } from '@/lib/anywhere-door/config'
import { acquireInstagramSyncLease, releaseInstagramSyncLease, withInstagramLeaseTransaction } from '@/lib/instagram/sync-state'
import { withInstagramWorkerAdmission } from '@/lib/instagram/maintenance-protocol'
import { fillOneArchivedVideoPoster } from '@/lib/anywhere-door/archived-video-poster-admin'
import { invalidateHomeAnywhereDoorCache } from '@/lib/home-data'

export const runtime = 'nodejs'
export const maxDuration = 45

type RouteContext = { params: Promise<{ postId: string }> }

export async function PATCH(request: Request, context: RouteContext) {
  const originError = rejectInvalidRequestOrigin(request)
  if (originError) return originError
  const guard = await requireAdmin('social_manage')
  if (!guard.user) return guard.response
  const { postId } = await context.params
  const body = await request.json().catch(() => null)
  if (body?.action === 'fill-video-poster') {
    if (!/^[a-zA-Z0-9_-]{1,191}$/.test(postId)) return NextResponse.json({ message: '动态不存在' }, { status: 404 })
    const limited = await enforceApiRateLimit(request,guard.user.id,{
      endpoint:'/api/admin/anywhere-door/posts:video-poster',ip:{limit:24,windowSeconds:600},user:{limit:8,windowSeconds:600},
    },'封面生成过于频繁，请稍后再试')
    if (limited) return limited
    try {
      const result = await fillOneArchivedVideoPoster(postId)
      if (result.kind === 'done') invalidateHomeAnywhereDoorCache()
      if (result.kind === 'done' || result.kind === 'nothing-to-do') return NextResponse.json(result, {headers:{'Cache-Control':'no-store'}})
      const messages = {
        'storage-not-ready':'媒体存储暂不可用',
        'busy':'同步任务正在处理，请稍后重试',
        'stale':'动态已更新，请刷新后重试',
        'unsupported-source':'这个视频不是受支持的站内归档文件',
      }
      return NextResponse.json({ message: messages[result.kind] }, {status:result.kind==='storage-not-ready'?503:409})
    } catch (failure) {
      const code = failure instanceof Error ? failure.message : ''
      if (code === 'POSTER_VIDEO_TOO_LARGE') return NextResponse.json({message:'视频超过本次封面提取大小限制'}, {status:413})
      console.error('[anywhere-door.poster]', {errorName:failure instanceof Error ? failure.name : 'unknown'})
      return NextResponse.json({message:'封面暂时无法生成，原视频不受影响'}, {status:503})
    }
  }
  const status = body?.status
  if (!['READY', 'HIDDEN', 'FAILED'].includes(status)) return NextResponse.json({ message: '状态无效' }, { status: 400 })
  if (!/^[a-zA-Z0-9_-]{1,191}$/.test(postId)) return NextResponse.json({ message: '动态不存在' }, { status: 404 })
  return withInstagramWorkerAdmission(prisma, ANYWHERE_DOOR_TARGET, async () => {
    const lease = await acquireInstagramSyncLease({ target: ANYWHERE_DOOR_TARGET })
    if (!lease.acquired) return NextResponse.json({ code: 'SYNC_BUSY', message: '同步任务正在处理，请稍后重试' }, { status: 409 })
    if (lease.generation === null) return NextResponse.json({ code: 'LEASE_STATE_INVALID', message: '同步状态暂不可用，请稍后重试' }, { status: 503 })
    try {
      const updated = await withInstagramLeaseTransaction({ target: ANYWHERE_DOOR_TARGET, token: lease.token, generation: lease.generation }, async (tx) => {
        const post = await tx.socialPost.findUnique({ where: { id: postId }, select: { id: true } })
        if (!post) return null
        return tx.socialPost.update({ where: { id: postId }, data: { status }, select: { id: true, status: true } })
      })
      if (!updated) return NextResponse.json({ message: '动态不存在' }, { status: 404 })
      return NextResponse.json({ post: updated })
    } finally {
      await releaseInstagramSyncLease(ANYWHERE_DOOR_TARGET, lease.token, lease.generation).catch(() => false)
    }
  })
}
