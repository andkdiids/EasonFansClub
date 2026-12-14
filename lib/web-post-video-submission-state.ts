/** Decisions for a submitted post; publication permission is never implied by video readiness. */
export type SubmittedVideoState = 'QUEUED' | 'PROCESSING' | 'READY' | 'FAILED'

export function isDurableVideoSource(state: string): state is 'QUEUED' | 'PROCESSING' | 'READY' {
  return state === 'QUEUED' || state === 'PROCESSING' || state === 'READY'
}

export function resolveSubmittedVideos(
  states: readonly SubmittedVideoState[],
  expectedCount: number,
): 'PROCESSING' | 'READY' | 'FAILED' {
  if (expectedCount < 1 || states.length !== expectedCount || states.some(state => state === 'FAILED')) return 'FAILED'
  return states.every(state => state === 'READY') ? 'READY' : 'PROCESSING'
}

export function planMediaReadyPost(requiresReview: boolean, scheduledAt: Date | null) {
  if (scheduledAt) return {
    status: 'DRAFT', publicationStatus: 'SCHEDULED',
    moderationStatus: requiresReview ? 'PENDING' : 'APPROVED', publishImmediately: false,
  } as const
  return requiresReview ? {
    status: 'PUBLISHED', publicationStatus: 'WAITING_REVIEW', moderationStatus: 'PENDING', publishImmediately: false,
  } as const : {
    status: 'PUBLISHED', publicationStatus: 'PUBLISHED', moderationStatus: 'APPROVED', publishImmediately: true,
  } as const
}

export function describeVideoSubmissionReceipt(state: string | null | undefined) {
  return state === 'PROCESSING' || state === 'FAILED'
    ? {videoProcessingStatus: state} : {}
}
