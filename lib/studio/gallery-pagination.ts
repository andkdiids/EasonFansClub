import type { StudioGallerySort } from './types'

export const STUDIO_GALLERY_PAGE_SIZE = 16

export function normalizeGalleryPage(value: unknown) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(1, Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(number))) : 1
}

export function normalizeGalleryPageSize(value: unknown) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.max(1, Math.min(48, Math.trunc(number))) : 24
}

export function clampGalleryPage(page: number, total: number, pageSize: number) {
  return Math.min(normalizeGalleryPage(page), Math.max(1, Math.ceil(total / pageSize)))
}

export function studioGalleryHref(sort: StudioGallerySort, tool: string | null, page: number) {
  const params = new URLSearchParams()
  if (sort === 'hot') params.set('sort', sort)
  if (tool && tool !== 'all') params.set('tool', tool)
  if (page > 1) params.set('page', String(page))
  return '/studio/gallery' + (params.size ? '?' + params.toString() : '')
}

export function galleryPageNumbers(page: number, last: number) {
  return [...new Set([1, last, ...Array.from({ length: 5 }, (_, index) => page + index - 2)])]
    .filter(value => value >= 1 && value <= last).sort((a, b) => a - b)
}
