export const PROFILE_VIDEO_BATCH_SIZE = 20

export function parseProfileVideoIds(value: string | null): string[] | null {
  if (!value) return null
  const ids = value.split(',')
  if (ids.length > PROFILE_VIDEO_BATCH_SIZE || ids.some((id) => !/^[A-Za-z0-9_-]{1,64}$/.test(id))) return null
  return [...new Set(ids)]
}

export type ProfileVideoStatus = 'PROCESSING' | 'FAILED' | 'WAITING_REVIEW'

export function profileVideoStatus(
  state: string | null | undefined,
  publicationStatus: string,
  moderationStatus: string,
): ProfileVideoStatus | undefined {
  if (state === 'PROCESSING' || state === 'FAILED') return state
  if (state === 'READY' && moderationStatus === 'PENDING'
    && (publicationStatus === 'WAITING_REVIEW' || publicationStatus === 'SCHEDULED')) return 'WAITING_REVIEW'
}
