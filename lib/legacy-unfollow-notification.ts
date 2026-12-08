/** Match only the legacy relationship-removal key for the exact recipient. */
export function isLegacyUnfollowNotificationKey(key: string | null, recipientId: string): boolean {
  if (!key || !recipientId) return false
  const parts = key.split(':')
  return parts.length === 3 && parts[0] === 'friend-removed' && Boolean(parts[1]) && parts[2] === recipientId
}
