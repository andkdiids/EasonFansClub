export type StudioRepairVersioning = 'never-versioned' | 'enabled-or-suspended' | 'unavailable'

function record(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

export function classifyStudioRepairVersioning(raw: unknown): StudioRepairVersioning {
  if (!record(raw) || raw.statusCode !== 200 || !record(raw.VersioningConfiguration)) return 'unavailable'
  const versioning = raw.VersioningConfiguration
  if (Object.keys(versioning).length === 0) return 'never-versioned'
  if (versioning.Status === 'Enabled' || versioning.Status === 'Suspended') return 'enabled-or-suspended'
  return 'unavailable'
}

export function createStudioRepairPreflightHandler(deps: {
  rejectOrigin: (request: Request) => Response | null;
  requireSuperAdmin: (request: Request) => Promise<{ user: { role: string } | null; response: Response | null }>;
  readVersioning: () => Promise<StudioRepairVersioning>;
}) {
  const answer = (status: number, versioning: StudioRepairVersioning) => Response.json(
    { versioning, privateCanaryVerified: false }, { status, headers: { 'Cache-Control': 'private, no-store' } },
  )
  return async (request: Request) => {
    if (request.method !== 'GET') return answer(405, 'unavailable')
    const site = request.headers.get('sec-fetch-site')
    if (site && site !== 'same-origin' && site !== 'none') return answer(403, 'unavailable')
    // Ordinary same-origin browser GETs may omit Origin. If provenance is
    // available, apply the normal app guard, and do not accept a sibling origin.
    const origin = request.headers.get('Origin')
    const referer = request.headers.get('Referer')
    const target = new URL(request.url).origin
    if (origin && origin !== target) return answer(403, 'unavailable')
    if (referer) {
      try { if (new URL(referer).origin !== target) return answer(403, 'unavailable') }
      catch { return answer(403, 'unavailable') }
    }
    if ((origin || referer) && deps.rejectOrigin(request)) return answer(403, 'unavailable')
    try {
      const auth = await deps.requireSuperAdmin(request)
      if (!auth.user) {
        const status = auth.response?.status
        return answer(status === 403 || status === 503 ? status : 401, 'unavailable')
      }
      if (auth.user.role !== 'SUPER_ADMIN') return answer(403, 'unavailable')
      const result = await deps.readVersioning()
      if (result === 'never-versioned') return answer(200, result)
      if (result === 'enabled-or-suspended') return answer(409, result)
      return answer(503, 'unavailable')
    } catch {
      return answer(503, 'unavailable')
    }
  }
}
