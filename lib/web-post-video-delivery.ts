import {postVideoAccessScope} from '@/lib/web-post-video-access'
import {webVideoRenditionMime} from '@/lib/web-post-video-references'
import {Readable} from 'node:stream'
import {NextResponse} from 'next/server'
import {hasAdminPermission} from '@/lib/admin-permissions'
import {resolveByteRange} from '@/lib/live-photo-range'
import {prisma} from '@/lib/prisma'
import {resolveRequestAuth} from '@/lib/security'
import {getPrivatePostVideoStorage} from '@/lib/web-post-video-storage'

const id = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const cache = 'private, no-store, max-age=0'

function notFound() {
  return NextResponse.json({message: '视频不可访问'}, {status: 404, headers: {'Cache-Control': cache, Vary: 'Cookie, Authorization'}})
}

export async function deliverWebPostVideo(request: Request, assetId: string, kind: 'video' | 'cover',
  publicShare?: Readonly<{postId: string; coverKey: string}>) {
  if (!id.test(assetId)) return notFound()
  const asset = await prisma.webPostVideoAsset.findFirst({
    where: {id: assetId, state: 'READY'},
    select: {ownerId: true, consumedByPostId: true, expiresAt: true, videoKey: true, coverKey: true, outputBytes: true},
  })
  if (!asset || (publicShare && (kind !== 'cover' || asset.consumedByPostId !== publicShare.postId
    || asset.coverKey !== publicShare.coverKey))) return notFound()
  const viewer = publicShare ? null : (await resolveRequestAuth(request)).user
  if (!asset.consumedByPostId) {
    if (!viewer || viewer.id !== asset.ownerId || asset.expiresAt.getTime() <= Date.now()) return notFound()
  } else {
    const post = await prisma.post.findUnique({where: {id: asset.consumedByPostId},
      select: {authorId: true, status: true, isDeleted: true, moderationStatus: true, publicationStatus: true,
        expiresAt: true, visibility: true, publishedAt: true,
        User: {select: {isDeleted: true, status: true, Profile: {select: {userId: true}}}},
        PostMedia: {where: {url: '/api/media/post-video/' + assetId + '/cover'}, take: 1, select: {id: true}},
      }})
    if (!post?.PostMedia.length) return notFound()
    const scope = postVideoAccessScope(asset.ownerId, post, viewer?.id, Date.now())
    if ((publicShare && scope !== 'PUBLIC') || scope === 'DENIED' || (scope === 'ADMIN' && (!viewer || !await hasAdminPermission(viewer, 'post_manage')))) {
      return notFound()
    }
  }

  const key = kind === 'video' ? asset.videoKey : asset.coverKey
  const storage = getPrivatePostVideoStorage()
  const mime = webVideoRenditionMime(assetId, key, kind)
  if (!key || !storage || !mime) return notFound()
  const total = asset.outputBytes ?? 0
  const requestRange = kind === 'video' ? request.headers.get('range') : null
  const range = requestRange ? resolveByteRange(requestRange, total) : null
  if (requestRange && !range) return new Response(null, {status: 416, headers: {
    'Cache-Control': cache, Vary: 'Cookie, Authorization', 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes */' + total,
  }})
  const length = range ? range.end - range.start + 1 : total
  try {
    const object = await storage.openRendition(key, AbortSignal.any([request.signal, AbortSignal.timeout(45_000)]),
      range ? 'bytes=' + range.start + '-' + range.end : undefined)
    const bytes = Number(object.headers['content-length'])
    const contentRange = range ? 'bytes ' + range.start + '-' + range.end + '/' + total : null
    if (!Number.isSafeInteger(bytes) || bytes < 1 || (kind === 'video' ? bytes !== length : bytes > 512 * 1024)
        || (contentRange && object.headers['content-range'] !== contentRange)) {
      object.destroy()
      return notFound()
    }
    const headers = new Headers({'Cache-Control': cache, Vary: 'Cookie, Authorization', 'Content-Type': mime,
      'Content-Length': String(bytes), 'X-Content-Type-Options': 'nosniff'})
    if (kind === 'video') headers.set('Accept-Ranges', 'bytes')
    if (contentRange) headers.set('Content-Range', contentRange)
    return new Response(Readable.toWeb(object) as ReadableStream<Uint8Array>, {status: range ? 206 : 200, headers})
  } catch {
    return notFound()
  }
}
