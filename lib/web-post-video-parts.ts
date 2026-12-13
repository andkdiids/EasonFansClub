const MiB = 1024 * 1024
const DEFAULT_PART_BYTES = 8 * MiB
const MAX_PARTS = 1_000
const VALID_ETAG = /^"?[a-f0-9]{32}"?$/i

export function createVideoPartPlan(declaredBytes: number, policyMaxBytes: number, partBytes = DEFAULT_PART_BYTES) {
  if (!Number.isSafeInteger(declaredBytes) || declaredBytes <= 0 || !Number.isSafeInteger(policyMaxBytes)
      || declaredBytes > policyMaxBytes || !Number.isSafeInteger(partBytes) || partBytes < MiB || partBytes > 32 * MiB) throw new Error('invalid_video_upload_size')
  const partCount = Math.ceil(declaredBytes / partBytes)
  if (partCount > MAX_PARTS) throw new Error('too_many_video_parts')
  return { declaredBytes, partBytes, partCount }
}
export type VideoPartPlan = ReturnType<typeof createVideoPartPlan>
export type ListedVideoPart = { partNumber: number; size: number; etag: string }

export function getVideoPartSize(plan: VideoPartPlan, number: number) {
  if (!Number.isSafeInteger(number) || number < 1 || number > plan.partCount) throw new Error('invalid_video_part_number')
  return number === plan.partCount ? plan.declaredBytes - (plan.partCount - 1) * plan.partBytes : plan.partBytes
}

/** The completion controller uses only provider-listed sizes and ETags, never the browser's list.
 * The route must finish all pages inside the uploader's serialized completion transition. */
export function validateVideoStorageParts(plan: VideoPartPlan, listed: readonly ListedVideoPart[]) {
  if (listed.length !== plan.partCount) throw new Error('video_upload_incomplete')
  const parts = new Map<number, string>()
  for (const {partNumber, size, etag} of listed) {
    if (parts.has(partNumber) || size !== getVideoPartSize(plan, partNumber) || !VALID_ETAG.test(etag)
      || etag.startsWith('"') !== etag.endsWith('"')) throw new Error('invalid_video_storage_part')
    parts.set(partNumber, etag)
  }
  return Array.from({length: plan.partCount}, (_, i) => ({ PartNumber: i + 1, ETag: parts.get(i + 1)! }))
}