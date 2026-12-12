/** Maximum persisted count for existing Shun modes; 2, 3 and 4 are valid. */
export const SHUN_CAPTURE_MAX_CANDIDATES = 4

export function hasShunCaptureSnapshot(value: unknown): value is unknown[] {
  return Array.isArray(value) && value.length >= 2 && value.length <= SHUN_CAPTURE_MAX_CANDIDATES
}

export function buildShunCaptureSnapshot(actorId: string, victimId: string, decoys: readonly string[], draw: (max: number) => number) {
  if (actorId === victimId || !actorId) throw new Error('SHUN_CAPTURE_INVALID_PARTICIPANTS')
  const seen = new Set([actorId, victimId])
  const ids = [actorId]
  for (const id of decoys) {
    if (id && !seen.has(id)) {
      seen.add(id)
      ids.push(id)
    }
  }
  for (let i = ids.length - 1; i > 0; i--) {
    const j = draw(i + 1)
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
  }
  return ids
}

/** Keep every valid first appearance in place; replace only invalid/repeated slots. */
export function prepareShunCaptureSlots(raw: readonly unknown[], actorId: string, victimId: string, eligible: ReadonlySet<string>) {
  const seen = new Set([victimId])
  const slots = raw.map((id) => {
    if (typeof id !== 'string' || !eligible.has(id) || seen.has(id)) return null
    seen.add(id)
    return id
  })
  // Malformed older data may have excluded the actor entirely, but there is
  // never permission to reveal an answer or silently substitute another actor.
  if (!seen.has(actorId)) {
    const missing = slots.indexOf(null)
    if (missing < 0 || !eligible.has(actorId)) return null
    slots[missing] = actorId
  }
  return slots
}

export function completeShunCaptureSlots(slots: readonly (string | null)[], replacements: readonly string[], victimId: string) {
  const seen = new Set(slots.filter((id): id is string => id !== null))
  seen.add(victimId)
  const missing = replacements.filter((id) => {
    if (!id || seen.has(id)) return false
    seen.add(id)
    return true
  })
  let offset = 0
  return slots.flatMap((id) => id !== null ? [id] : offset < missing.length ? [missing[offset++]] : [])
}

export function visibleShunCaptureIds(ids: readonly string[], actorId: string, goldenDecoyId: string | null, golden: boolean) {
  // On a narrow pool the actual minimum is two even in the golden window.
  if (!golden || ids.length <= 2) return [...ids]
  // Choose the hidden decoy independently of the shuffled display order.
  const hidden = ids.filter((id) => id !== actorId && id !== goldenDecoyId).sort()[0]
  return ids.filter((id) => id !== hidden)
}
