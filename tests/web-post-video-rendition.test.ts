import assert from 'node:assert/strict'
import { test } from 'node:test'
import { webVideoRenditionMime } from '@/lib/web-post-video-references'

test('video cover delivery and cleanup accept both exact JPEG and WebP attempt keys', () => {
  const asset = 'bbbb0000-1111-2222-3333-444455556666'
  const attempt = '88889999-0000-aaaa-bbbb-ccccddddffff'
  const prefix = 'web-post-video/ready/' + asset + '/' + attempt + '/'
  assert.equal(webVideoRenditionMime(asset, prefix + 'cover.jpg', 'cover'), 'image/jpeg')
  assert.equal(webVideoRenditionMime(asset, prefix + 'cover.webp', 'cover'), 'image/webp')
  assert.equal(webVideoRenditionMime(asset, prefix + 'video.mp4', 'video'), 'video/mp4')
  for (const path of ['cover.png','video.mp4','cover.jpg/../cover.webp','cover.webp?x=1','../cover.webp']) {
    assert.equal(webVideoRenditionMime(asset, prefix + path, 'cover'), null)
  }
  assert.equal(webVideoRenditionMime(attempt, prefix + 'cover.webp', 'cover'), null)
})
