import type { EquippedBadgeView } from './badge-types'

export const PUBLIC_EQUIPMENT_WARM_TTL_MS = 15_000
const MAX_RETAINED_BADGES = 512
const MAX_RETAINED_BYTES = 256 * 1024
let entry: { viewer: string; uid: number; acceptedAt: number; badges: EquippedBadgeView[] } | null = null

/** One in-memory, already public projection from the viewer's own mutation.
 * This is never persisted, used to authorize, or applied to a fresh API result. */
export function rememberPublicBadgeEquipment(viewer: string, uid: number, publicBadges: EquippedBadgeView[], now = Date.now()) {
  entry = null
  if (!viewer || uid <= 0 || publicBadges.length > MAX_RETAINED_BADGES) return
  if (new TextEncoder().encode(JSON.stringify(publicBadges)).length > MAX_RETAINED_BYTES) return
  entry = { viewer, uid, acceptedAt: now, badges: [...publicBadges] }
}

export function clearPublicBadgeEquipment() { entry = null }

export function restoreWarmPublicBadgeEquipment(viewer: string, uid: number, snapshotAt: number | undefined, now = Date.now()) {
  if (!entry) return undefined
  if (entry.viewer !== viewer || now < entry.acceptedAt || now - entry.acceptedAt >= PUBLIC_EQUIPMENT_WARM_TTL_MS) {
    entry = null
    return undefined
  }
  // The source is known to be a navigation snapshot. Newer or unversioned
  // objects stay authoritative, and an already expired badge is not revived.
  if (!snapshotAt || snapshotAt >= entry.acceptedAt || entry.uid !== uid) return undefined
  return entry.badges.filter((badge) => !badge.expiresAt || Date.parse(badge.expiresAt) > now)
}

export function observeFreshPublicBadgeEquipment(viewer: string, uids: Iterable<number>, requestStartedAt: number) {
  if (!entry || entry.viewer !== viewer || requestStartedAt <= entry.acceptedAt) return
  for (const uid of uids) {
    if (uid === entry.uid) { entry = null; return }
  }
}
