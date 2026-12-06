export const PACK_LIFECYCLE = ['LISTED', 'DELISTED', 'DELETED'] as const
export type PackLifecycle = (typeof PACK_LIFECYCLE)[number]
export type PackAdminAction = 'edit' | 'delist' | 'relist' | 'delete' | 'disable-assets' | 'restore-assets'

type PackState = {
  lifecycle: PackLifecycle
  status: 'PENDING' | 'APPROVED' | 'REJECTED'
  moderationStatus: 'NORMAL' | 'VIOLATION'
  assetsDisabled: boolean
}

export function nextPackState(pack: PackState, action: PackAdminAction): {
  lifecycle?: PackLifecycle
  assetsDisabled?: boolean
} | null {
  if (action === 'disable-assets') return { assetsDisabled: true }
  if (action === 'restore-assets') return { assetsDisabled: false }
  if (action === 'delete') return { lifecycle: 'DELETED' }
  if (pack.lifecycle === 'DELETED') return null
  if (action === 'edit') return {}
  if (pack.status !== 'APPROVED') return null
  if (action === 'delist') return { lifecycle: 'DELISTED' }
  return pack.moderationStatus === 'NORMAL' && !pack.assetsDisabled ? { lifecycle: 'LISTED' } : null
}

export function canUsePack(pack: PackState, alreadyAdded: boolean): boolean {
  return pack.status === 'APPROVED' && pack.moderationStatus === 'NORMAL' && !pack.assetsDisabled &&
    (pack.lifecycle === 'LISTED' || pack.lifecycle === 'DELISTED' && alreadyAdded)
}

export function canBrowsePack(pack: PackState): boolean {
  return canUsePack(pack, false)
}
