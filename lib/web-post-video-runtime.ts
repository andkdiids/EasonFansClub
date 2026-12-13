import {isAbsolute} from 'node:path'
import {getVideoPostSettings} from './web-post-video-settings-store'
import {applyVideoPostPilot, resolveVideoPostPolicy} from './web-post-video-settings'

export function isWebPostVideoProcessorConfigured() {
  return process.env.WEB_POST_VIDEO_PROCESSOR_READY === '1' && isAbsolute(process.env.WEB_POST_VIDEO_FFPROBE_PATH || '')
}

export async function getActiveWebPostVideoPolicy(audience: Parameters<typeof applyVideoPostPilot>[2]) {
  if (!isWebPostVideoProcessorConfigured()) return null
  const settings = applyVideoPostPilot(await getVideoPostSettings(), process.env.WEB_POST_VIDEO_PILOT_USER_ID, audience)
  return resolveVideoPostPolicy(settings, {
    maxBytes: 128 * 1024 * 1024, maxCount: 3, maxPixels: 8_400_000, maxFrameRate: 60,
    maxConcurrentUploads: 2, maxReservedUploadBytes: 256 * 1024 * 1024,
  })
}
