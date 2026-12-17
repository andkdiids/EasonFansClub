import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { composerMediaPositions, parseComposerMediaOrder } from '../lib/composer-media-order'
import { reorderContentImageUrls } from '../lib/content-images'

test('内容图片排序保持 URL 唯一且可移动到任意位置', () => {
  const urls = ['a', 'b', 'c', 'd']
  assert.deepEqual(reorderContentImageUrls(urls, 0, 4), ['b', 'c', 'd', 'a'])
  assert.deepEqual(reorderContentImageUrls(urls, 3, 0), ['d', 'a', 'b', 'c'])
  assert.deepEqual(reorderContentImageUrls(urls, 1, 3), ['a', 'c', 'b', 'd'])
  assert.deepEqual(reorderContentImageUrls(urls, 2, 3), urls)
})

test('发帖图片使用指针/HTML5 拖拽并按数组顺序写入 sortOrder', () => {
  const uploader = readFileSync('components/ContentImageUploader.tsx', 'utf8')
  const posts = readFileSync('app/api/posts/route.ts', 'utf8')
  assert.match(uploader, /onPointerDown=/)
  assert.match(uploader, /onPointerMove=/)
  assert.match(uploader, /draggable/)
  assert.match(uploader, /onDragOver=/)
  assert.match(posts, /imagePositions = mediaOrder && composerMediaPositions\(mediaOrder\)\.images/)
  assert.match(posts, /tx\.postMedia\.createMany\(\{\s*data:\s*imageUrls\.map\(\(url,\s*index\)\s*=>\s*\{\s*const sortOrder = imagePositions\?\.\[index\] \?\? index/)
  // Both branches consume this same absolute sortOrder (plain image and live photo).
  assert.match(posts, /type: 'IMAGE' as const, url, sortOrder \}/)
  assert.match(posts, /type: 'LIVE_PHOTO' as const,[^}]*\bsortOrder,\s*livePhotoId/)
})

test('reordered images keep their relative order both in legacy and interleaved video payloads', () => {
  const reordered = reorderContentImageUrls(['/photo-a', '/photo-b', '/photo-c'], 2, 0)
  const persist = (positions?: readonly number[]) =>
    reordered.map((url, index) => [url, positions?.[index] ?? index])
  assert.deepEqual(persist(), [['/photo-c', 0], ['/photo-a', 1], ['/photo-b', 2]])
  const mixed = composerMediaPositions(parseComposerMediaOrder({ version: 1, kinds: 'IVIVI' }, 3, 2)!)
  assert.deepEqual(persist(mixed.images), [['/photo-c', 0], ['/photo-a', 2], ['/photo-b', 4]])
  assert.deepEqual(mixed.videos, [1, 3])
})
