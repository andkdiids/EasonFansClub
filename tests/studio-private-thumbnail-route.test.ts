import assert from 'node:assert/strict'
import Module from 'node:module'
import test from 'node:test'
import { readStudioThumbnailSource, renderStudioThumbnail, thumbnailMarker } from '../lib/studio/thumbnail-core'

test('Studio thumbnail Next route denies invalid sessions, disables public cache and serves correct bytes', async () => {
  const source = readStudioThumbnailSource({ version: 1, tool: 'beads', pattern: { width: 2, height: 1, palette: [{ hex: '#def' }], cells: [0, -1] } })
  assert.ok(source.ok)
  const { bytes, digest } = await renderStudioThumbnail(source)
  let viewer: string | null = null
  let accesses = 0
  const row = { id: 'work-a', userId: 'owner-a', toolSlug: 'beads', userActive: true,
    updatedAt: new Date(), visibility: 'PRIVATE', reviewStatus: 'PENDING', thumbnailUrl: thumbnailMarker(digest) }
  const loader = Module as unknown as { _load: (request: string, parent?: unknown, main?: boolean) => unknown }
  const previousLoad = loader._load
  const service = await import('../lib/studio/thumbnail-service')
  loader._load = function (request: string, parent?: unknown, main?: boolean) {
    if (request === '@/lib/admin-permissions') return { hasAdminPermission: async () => false }
    if (request === '@/lib/security') return { requireRequestUser: async () => viewer ? { user: { id: viewer } } : { user: null, response: new Response(null, { status: 401 }) } }
    if (request === '@/lib/studio/private-thumbnail-store') return { readPrivateThumbnailAuthority: async () => ({ row, canModerate: false }) }
    if (request === '@/lib/studio/thumbnail-service') return service
    if (request === '@/lib/tencent-cos') return { getCosObject: async () => { accesses++; return bytes } }
    return previousLoad.call(this, request, parent, main)
  }
  try {
    const { GET } = await import('../app/api/studio/projects/[projectId]/thumbnail/route')
    const call = () => GET(new Request('http://isolated.invalid/api/studio/projects/work-a/thumbnail?v=' + digest), { params: Promise.resolve({ projectId: 'work-a' }) })
    for (const [account, status] of [[null, 401], ['other-user', 404], ['owner-a', 200]] as const) {
      viewer = account
      const response = await call()
      assert.equal(response.status, status)
      assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0')
      assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin')
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
      assert.equal(response.headers.get('vary'), 'Cookie, Authorization')
      if (status === 200) {
        assert.equal(response.headers.get('content-type'), 'image/webp')
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes)
      }
    }
    assert.equal(accesses, 1)
  } finally { loader._load = previousLoad }
})
