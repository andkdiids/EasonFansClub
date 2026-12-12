import { isStudioThumbnailId } from './thumbnail-core'
import { repairBlankStudioThumbnailBatch, type StudioRepairAttachment, type StudioRepairRow, type StudioRepairStorage } from './thumbnail-history-repair'

export function createStudioAdminThumbnailRepairHandler(deps: {
  enabled: () => boolean;
  rejectOrigin: (request: Request) => Response | null;
  requireAdmin: (request: Request) => Promise<{ user: { id: string; role: string } | null; response: Response | null }>;
  readEligible: (projectId: string, now: Date) => Promise<StudioRepairRow | null>;
  storageFor: () => StudioRepairStorage;
  auditedAttach: (expected: StudioRepairAttachment, actorId: string) => Promise<boolean>;
  now?: () => Date;
}) {
  const respond = (status: number, result: string) =>
    Response.json({ result }, { status, headers: { 'Cache-Control': 'private, no-store' } })
  return async (request: Request, projectId: string) => {
    if (request.method !== 'POST' || !deps.enabled()) return respond(404, 'not-found')
    const invalidOrigin = deps.rejectOrigin(request)
    if (invalidOrigin) return invalidOrigin
    if (!request.headers.has('origin')) return respond(403, 'not-authorized')
    const auth = await deps.requireAdmin(request)
    if (!auth.user) return auth.response || respond(401, 'not-authorized')
    if (auth.user.role !== 'SUPER_ADMIN' || !isStudioThumbnailId(auth.user.id)) return respond(403, 'not-authorized')
    if (!isStudioThumbnailId(projectId)) return respond(404, 'not-found')
    const actorId = auth.user.id
    const now = deps.now?.() ?? new Date()
    try {
      const row = await deps.readEligible(projectId, now)
      if (!row || row.id !== projectId) return respond(404, 'not-eligible')
      let intent: StudioRepairAttachment | undefined
      // No external audit gap: the production attachment and logged rollback facts are
      // committed in the same transaction. No row IDs, hashes or signed URLs enter the HTTP body.
      const counts = await repairBlankStudioThumbnailBatch([row], now, {
        ensurePrivateDerivative: candidate => deps.storageFor().ensurePrivateDerivative(candidate),
        recordIntent: async candidate => { intent = candidate },
        attachIfCurrent: candidate => {
          if (intent !== candidate) return Promise.resolve(false)
          return deps.auditedAttach(candidate, actorId)
        },
      })
      if (counts.attached === 1) return respond(200, 'attached')
      if (counts['source-changed']) return respond(409, 'source-changed')
      if (counts['retry-storage'] || counts['retry-database']) return respond(503, 'repair-unavailable')
      return respond(404, 'not-eligible')
    } catch {
      return respond(503, 'repair-unavailable')
    }
  }
}
