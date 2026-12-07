export type BadgeWorkspaceOrder = 'sortOrder' | 'ownerCount' | 'rate' | 'createdAt'
export type BadgeWorkspaceFilters = {
  query: string
  enabled: string
  visibility: string
  rarity: string
  grantType: string
  seriesId: string
  availability: string
  createdFrom: string
  createdThrough: string
  minOwners: string
  maxOwners: string
  order: BadgeWorkspaceOrder
}

export const EMPTY_BADGE_FILTERS: BadgeWorkspaceFilters = {
  query: '', enabled: '', visibility: '', rarity: '', grantType: '', seriesId: '',
  availability: '', createdFrom: '', createdThrough: '', minOwners: '', maxOwners: '', order: 'sortOrder',
}

export type BadgeWorkspaceRow = {
  id: string
  name: string
  code: string
  slug: string
  isEnabled: boolean
  visibility: string
  rarity: string
  grantType: string
  seriesId: string | null
  availabilityStatus: string
  availableFrom: string | null
  availableUntil: string | null
  createdAt: string
  ownerCount: number
  ownershipStats: { rate: number } | null
  sortOrder: number
}

export function isLimitedBadge(row: Pick<BadgeWorkspaceRow, 'rarity' | 'availableFrom' | 'availableUntil'>) {
  return row.rarity === 'LIMITED' || Boolean(row.availableFrom || row.availableUntil)
}

function dayKeyInShanghai(iso: string) {
  const epoch = Date.parse(iso)
  return Number.isFinite(epoch) ? new Date(epoch + 8 * 60 * 60 * 1000).toISOString().slice(0, 10) : ''
}

export function filterBadgeWorkspace<T extends BadgeWorkspaceRow>(badges: readonly T[], filter: BadgeWorkspaceFilters): T[] {
  const keyword = filter.query.trim().toLocaleLowerCase()
  return badges.filter((badge) => {
    if (keyword && ![badge.name, badge.code, badge.slug].some((value) => value.toLocaleLowerCase().includes(keyword))) return false
    if (filter.enabled && badge.isEnabled !== (filter.enabled === 'true')) return false
    if (filter.visibility && badge.visibility !== filter.visibility) return false
    if (filter.rarity && badge.rarity !== filter.rarity) return false
    if (filter.grantType && badge.grantType !== filter.grantType) return false
    if (filter.seriesId && badge.seriesId !== filter.seriesId) return false
    if (filter.availability === 'LIMITED' && !isLimitedBadge(badge)) return false
    if (filter.availability && filter.availability !== 'LIMITED' && badge.availabilityStatus !== filter.availability) return false
    if (filter.minOwners && badge.ownerCount < Number(filter.minOwners)) return false
    if (filter.maxOwners && badge.ownerCount > Number(filter.maxOwners)) return false
    if (filter.createdFrom || filter.createdThrough) {
      const day = dayKeyInShanghai(badge.createdAt)
      if (!day || (filter.createdFrom && day < filter.createdFrom) || (filter.createdThrough && day > filter.createdThrough)) return false
    }
    return true
  }).sort((a, b) => {
    const order = filter.order === 'ownerCount' ? b.ownerCount - a.ownerCount
      : filter.order === 'rate' ? (b.ownershipStats?.rate ?? 0) - (a.ownershipStats?.rate ?? 0)
        : filter.order === 'createdAt' ? b.createdAt.localeCompare(a.createdAt) : 0
    return order || a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
  })
}

export type BadgeWorkspacePageSize = 50 | 60 | 120 | 'all'
export const DEFAULT_BADGE_WORKSPACE_PAGE_SIZE = 50

export function parseBadgeWorkspacePageSize(value: string | null): BadgeWorkspacePageSize {
  if (value === 'all') return 'all'
  if (value === '60') return 60
  if (value === '120') return 120
  return DEFAULT_BADGE_WORKSPACE_PAGE_SIZE
}

export function paginateBadgeWorkspace<T>(items: readonly T[], requestedPage: number, pageSize: BadgeWorkspacePageSize = DEFAULT_BADGE_WORKSPACE_PAGE_SIZE) {
  const size = pageSize === 'all' ? Math.max(1, items.length) : pageSize
  const pageCount = Math.max(1, Math.ceil(items.length / size))
  const page = Math.max(1, Math.min(pageCount, Number.isSafeInteger(requestedPage) ? requestedPage : 1))
  const offset = (page - 1) * size
  return { page, pageCount, rows: items.slice(offset, offset + size), first: items.length ? offset + 1 : 0, last: Math.min(offset + size, items.length) }
}
