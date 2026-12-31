import {getWebPostVideoProbe} from './web-post-video-probe-runtime'
import {getVideoPostSettings} from './web-post-video-settings-store'
import {applyVideoPostAdminDuration, applyVideoPostPilot, resolveVideoPostPolicy} from './web-post-video-settings'
import {prisma} from '@/lib/prisma'

export function isWebPostVideoProcessorConfigured() {
  return getWebPostVideoProbe() !== null
}

/** Limit worker claiming itself when only the single private pilot is enabled. */
export async function getWebPostVideoWorkerScope(): Promise<{ownerId?: string} | null> {
  if (!isWebPostVideoProcessorConfigured()) return null
  const configured = await getVideoPostSettings()
  const pilotId = configured.pilotUserId ?? process.env.WEB_POST_VIDEO_PILOT_USER_ID?.trim()
  if (configured.enabled) return {}
  const pilot = applyVideoPostPilot(configured, pilotId, 'worker')
  return pilot.enabled && pilotId ? {ownerId:pilotId} : null
}

export async function getActiveWebPostVideoPolicy(audience: Parameters<typeof applyVideoPostPilot>[2]) {
  if (!isWebPostVideoProcessorConfigured()) return null
  const configured = await getVideoPostSettings()
  const owner = configured.enabled && audience !== 'worker'
    ? await prisma.user.findUnique({where:{id:audience.userId},select:{role:true,status:true,isDeleted:true}})
    : null
  const role = owner?.status === 'ACTIVE' && !owner.isDeleted ? owner.role : null
  // Only a trusted database role may select the administrator duration policy.
  // The worker sentinel is a scheduling gate, never the policy for an asset.
  const settings = applyVideoPostPilot(applyVideoPostAdminDuration(configured, role), process.env.WEB_POST_VIDEO_PILOT_USER_ID, audience)
  return resolveVideoPostPolicy(settings, {
    maxBytes: 128 * 1024 * 1024, maxCount: 3, maxPixels: 8_400_000, maxFrameRate: 60,
    maxConcurrentUploads: 2, maxReservedUploadBytes: 256 * 1024 * 1024,
  })
}
