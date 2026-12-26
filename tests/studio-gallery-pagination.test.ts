import assert from 'node:assert/strict'
import test from 'node:test'
import { clampGalleryPage, galleryPageNumbers, normalizeGalleryPage, normalizeGalleryPageSize, STUDIO_GALLERY_PAGE_SIZE, studioGalleryHref } from '../lib/studio/gallery-pagination'

test('101 works can be browsed across seven 16-item pages with a five-item last page', () => {
  assert.equal(STUDIO_GALLERY_PAGE_SIZE, 16)
  const ids = Array.from({ length: 101 }, (_, i) => i + 1)
  const pages = Array.from({ length: 7 }, (_, i) => ids.slice(i * STUDIO_GALLERY_PAGE_SIZE, (i + 1) * STUDIO_GALLERY_PAGE_SIZE))
  assert.deepEqual(pages.map(page => page.length), [16, 16, 16, 16, 16, 16, 5])
  assert.deepEqual(pages.flat(), ids)
  assert.equal(clampGalleryPage(99, 101, 16), 7)
  assert.equal(clampGalleryPage(99, 0, 16), 1)
  assert.equal(clampGalleryPage(7, 96, 16), 6)
})

test('URL keeps sort and tool, resets page cleanly, and page sizes preserve API defaults', () => {
  assert.equal(studioGalleryHref('hot', 'beads', 4), '/studio/gallery?sort=hot&tool=beads&page=4')
  assert.equal(studioGalleryHref('latest', 'all', 1), '/studio/gallery')
  assert.equal(normalizeGalleryPage('Infinity'), 1)
  assert.equal(normalizeGalleryPage(-3), 1)
  assert.equal(normalizeGalleryPageSize(undefined), 24)
  assert.equal(normalizeGalleryPageSize(999), 48)
  assert.deepEqual(galleryPageNumbers(5, 10), [1, 3, 4, 5, 6, 7, 10])
})
