type CountInput = { total: number; issued: number; reserved: number; unnumbered: number }
type NumberedAssignment = { issued: true; reserved: boolean } | { issued: false; reserved: boolean; historicalOwner: boolean }

export function editionCapacity({total, issued, reserved, unnumbered}: CountInput) {
  if (![total, issued, reserved, unnumbered].every(Number.isSafeInteger) || total < 1 || Math.min(issued,reserved,unnumbered) < 0 || issued > total || reserved > total-issued) {
    throw new RangeError('invalid edition capacity')
  }
  const publicSlots = total-issued-reserved
  return {publicSlots, newPublicSlots:Math.max(0,publicSlots-unnumbered), preservesExisting: publicSlots>=unnumbered}
}

/** Eligibility/capacity only; callers must hold the edition lock and commit with ownership. */
export function editionGrantAllowed(state: CountInput, action: NumberedAssignment) {
  if(action.issued === true) return true
  const c = editionCapacity(state)
  if(action.historicalOwner && state.unnumbered===0) return false
  if(action.reserved) return state.reserved>0
  return action.historicalOwner ? c.publicSlots>0 : c.newPublicSlots>0
}
