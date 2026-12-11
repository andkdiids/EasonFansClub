import { getPublicBadgeObjectKey } from '@/lib/badge-static-url'
import { createStaticBadgeHandler } from '@/lib/badge-static-handler'
import { getClientIpResolution } from '@/lib/client-ip'
import { buildPublicMediaUrl } from '@/lib/media-url'
import { prisma } from '@/lib/prisma'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_PUBLIC_BADGES = 4_096

const handler = createStaticBadgeHandler({
  loadPublished: async () => {
    // Original COS readability is not a grant to spend application decoder
    // resources. Only whole-site published badge artwork is permitted here.
    const badges = await prisma.badge.findMany({
      where: { visibility: 'PUBLIC', isActive: true, isEnabled: true, isWearable: true, iconUrl: { not: null } },
      select: { iconUrl: true },
      orderBy: { id: 'asc' },
      take: MAX_PUBLIC_BADGES,
    })
    return new Set(badges.flatMap(({ iconUrl }) => getPublicBadgeObjectKey(iconUrl) || []))
  },
  caller: request => getClientIpResolution(request).ip,
  fetchPublished: key => fetch(buildPublicMediaUrl(key), {
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(4000),
  }),
})

export async function GET(request: Request) {
  return handler(request)
}
