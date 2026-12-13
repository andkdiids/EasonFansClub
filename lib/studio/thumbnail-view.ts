import { publicImageUrl } from '@/lib/images'
import { privateThumbnailSource } from './thumbnail-core'

export function studioThumbnailView(id: string, value: string | null) {
  if (!value) return null
  if (value.startsWith('studio-thumb:')) return privateThumbnailSource(id, value)
  return publicImageUrl(value)
}

/** Public immutable share cards must never bake bytes from a guarded thumbnail. */
export function legacyStudioShareThumbnail(value: string | null) {
  return value?.startsWith('studio-thumb:') ? null : publicImageUrl(value)
}
