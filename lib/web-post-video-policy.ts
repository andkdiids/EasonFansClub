export type DurationLimitSeconds = 15 | 30 | 60 | null
export type Policy = Readonly<{
  enabled: boolean; maxDurationSeconds: DurationLimitSeconds; maxBytes: number; maxCount: number;
  maxPixels: number; maxFrameRate: number; maxConcurrentUploads: number; maxReservedUploadBytes: number
}>
type Measured = Readonly<{ durationMs: number; bytes: number; width: number; height: number; frameRate: number }>
type OwnedReady = Readonly<{ ownerId: string; state: 'READY'; measured: Measured; consumedByPostId: string | null }>
export class VideoPolicyError extends Error { readonly code: string; constructor(code: string) { super(code); this.code = code } }
function reject(code: string): never { throw new VideoPolicyError(code) }
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const safeNonnegative = (value: unknown): value is number => value === 0 || positive(value)
export function parseVideoPolicy(input: unknown): Policy {
  if (!input || typeof input !== 'object') reject('invalid_policy')
  const config = input as Record<string, unknown>
  const { enabled, maxDurationSeconds, maxBytes, maxCount, maxPixels, maxFrameRate, maxConcurrentUploads, maxReservedUploadBytes } = config
  if (typeof enabled !== 'boolean' || !(maxDurationSeconds === null || maxDurationSeconds === 15 || maxDurationSeconds === 30 || maxDurationSeconds === 60)
      || !positive(maxBytes) || !positive(maxCount) || !positive(maxPixels) || !positive(maxFrameRate)
      || !positive(maxConcurrentUploads) || !positive(maxReservedUploadBytes) || maxReservedUploadBytes < maxBytes) reject('invalid_policy')
  return { enabled, maxDurationSeconds, maxBytes, maxCount, maxPixels, maxFrameRate, maxConcurrentUploads, maxReservedUploadBytes }
}
function checkMedia(m: Measured, p: Policy, useDurationLimit: boolean) {
  if (!positive(m.durationMs) || !positive(m.bytes) || !positive(m.width) || !positive(m.height)
      || !Number.isFinite(m.frameRate) || m.frameRate <= 0) reject('invalid_probe')
  if (m.bytes > p.maxBytes || m.width > Math.floor(p.maxPixels / m.height) || m.frameRate > p.maxFrameRate) reject('resource_limit')
  if (useDurationLimit && p.maxDurationSeconds !== null && m.durationMs > p.maxDurationSeconds * 1_000) reject('duration_limit')
}
// source and output are trusted ffprobe + storage observations, never accepted from the browser.
// Integer ms are rounded conservatively by caller: source floor; actual output duration ceil.
export function checkTrimRange(source: Measured, startMs: unknown, endMs: unknown, currentPolicy: Policy) {
  if (!currentPolicy.enabled) reject('disabled')
  checkMedia(source, currentPolicy, false)
  if (!safeNonnegative(startMs) || !positive(endMs) || endMs <= startMs || endMs > source.durationMs) reject('invalid_range')
  if (currentPolicy.maxDurationSeconds !== null && endMs - startMs > currentPolicy.maxDurationSeconds * 1_000) reject('duration_limit')
  return { startMs, endMs }
}
export function checkFinalOutput(measured: Measured, currentPolicy: Policy) {
  if (!currentPolicy.enabled) reject('disabled')
  checkMedia(measured, currentPolicy, true)
}
/** Caller authenticates/authorizes post edit, locks target ownership/revision and claims new asset rows atomically.
 * Retained IDs must come from existing relations of that same post, not payload or deprecated policy cache.
 * A replacement is a new asset ID. Removing or reordering retained refs creates no new association. */
export function checkSubmission(
  ownerId: string, postId: string, requestedIds: readonly string[], retainedIdsFromDb: ReadonlySet<string>,
  readyAssetsFromDb: ReadonlyMap<string, OwnedReady>, freshPolicy: Policy,
) {
  const seen = new Set<string>(); const additions: string[] = []
  for (const id of requestedIds) {
    if (typeof id !== 'string' || !id || seen.has(id)) reject('invalid_assets')
    seen.add(id)
    if (retainedIdsFromDb.has(id)) continue
    additions.push(id)
  }
  if (!additions.length) return additions
  if (!freshPolicy.enabled) reject('disabled')
  if (requestedIds.length > freshPolicy.maxCount) reject('count_limit')
  for (const id of additions) {
    const asset = readyAssetsFromDb.get(id)
    if (!asset || asset.ownerId !== ownerId || asset.state !== 'READY' || (asset.consumedByPostId !== null && asset.consumedByPostId !== postId)) reject('unavailable_asset')
    checkFinalOutput(asset.measured, freshPolicy)
  }
  return additions
}
/** Only a precondition; read counters/reserve bytes in the same owner-scoped transaction.
 * Counter includes live reservations, release idempotently when complete/expired/cancelled.
 * Confirm actual provider object size after complete; client declared bytes isn't evidence. */
export function checkUploadReservation(declaredBytes: unknown, activeFromDb: number, reservedFromDb: number, freshPolicy: Policy) {
  if (!freshPolicy.enabled) reject('disabled')
  if (!positive(declaredBytes) || declaredBytes > freshPolicy.maxBytes) reject('resource_limit')
  if (!safeNonnegative(activeFromDb) || !safeNonnegative(reservedFromDb)) reject('invalid_quota')
  if (activeFromDb >= freshPolicy.maxConcurrentUploads || reservedFromDb > freshPolicy.maxReservedUploadBytes - declaredBytes) reject('upload_quota')
}
