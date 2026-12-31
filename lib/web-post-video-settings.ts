import { parseVideoPolicy, VideoPolicyError, type DurationLimitSeconds, type Policy } from './web-post-video-policy'

export type VideoPostSettings = Readonly<{
  enabled: boolean
  maxDurationSeconds: DurationLimitSeconds
  adminMaxDurationSeconds?: DurationLimitSeconds
  maxBytes: number | null
  maxCount: number | null
  pilotUserId?: string
}>

export const DEFAULT_VIDEO_POST_SETTINGS: VideoPostSettings = Object.freeze({
  enabled: false,
  maxDurationSeconds: 60,
  maxBytes: null,
  maxCount: null,
})

/** Disabled public setting can admit one explicitly configured internal test account at 15 seconds. */
export function applyVideoPostPilot(
  settings: VideoPostSettings,
  rawPilotUserId: string | undefined,
  audience: 'worker' | {userId: string; privatePost?: boolean},
): VideoPostSettings {
  const pilotUserId = settings.pilotUserId ?? rawPilotUserId?.trim()
  if (settings.enabled || settings.maxDurationSeconds !== 15 || !pilotUserId || !/^[a-zA-Z0-9_-]{8,80}$/.test(pilotUserId)) {
    return settings
  }
  if (audience === 'worker' || (audience.userId === pilotUserId && audience.privatePost !== false)) {
    return {enabled: true, maxDurationSeconds: settings.maxDurationSeconds, maxBytes: settings.maxBytes, maxCount: settings.maxCount}
  }
  return settings
}

// Legacy filters remain valid. The disabled private pilot is never expanded.
export function applyVideoPostAdminDuration(settings: VideoPostSettings, role: string | null): VideoPostSettings {
  if (!settings.enabled || (role !== 'ADMIN' && role !== 'SUPER_ADMIN')) return settings
  return {...settings, maxDurationSeconds: settings.adminMaxDurationSeconds ?? null}
}

const keys = ['enabled', 'maxDurationSeconds', 'maxBytes', 'maxCount'] as const
const isPilotId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(id)
const unsetOrPositive = (value: unknown): value is number | null =>
  value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value > 0)

/** A complete replacement of the one server-owned setting; no arbitrary setting keys or worker options. */
export function parseVideoPostSettings(input: unknown): VideoPostSettings {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new VideoPolicyError('invalid_settings')
  const raw = input as Record<string, unknown>
  const hasPilot = Object.prototype.hasOwnProperty.call(raw, 'pilotUserId')
  const hasAdminDuration = Object.prototype.hasOwnProperty.call(raw, 'adminMaxDurationSeconds')
  if (Object.keys(raw).length !== keys.length + Number(hasPilot) + Number(hasAdminDuration) || !keys.every((key) => Object.prototype.hasOwnProperty.call(raw, key))) {
    throw new VideoPolicyError('invalid_settings')
  }
  const { enabled, maxDurationSeconds, maxBytes, maxCount } = raw
  if (typeof enabled !== 'boolean'
      || !(maxDurationSeconds === 15 || maxDurationSeconds === 30 || maxDurationSeconds === 60 || maxDurationSeconds === null)
      || !unsetOrPositive(maxBytes) || !unsetOrPositive(maxCount)) throw new VideoPolicyError('invalid_settings')
  const adminDuration = raw.adminMaxDurationSeconds
  if (hasAdminDuration && !(adminDuration === 15 || adminDuration === 30 || adminDuration === 60 || adminDuration === null)) throw new VideoPolicyError('invalid_settings')
  if (hasPilot && (!isPilotId(raw.pilotUserId) || enabled || maxDurationSeconds !== 15)) throw new VideoPolicyError('invalid_settings')
  return { enabled, maxDurationSeconds, maxBytes, maxCount, ...(hasAdminDuration ? {adminMaxDurationSeconds: adminDuration as DurationLimitSeconds} : {}), ...(hasPilot ? {pilotUserId: raw.pilotUserId as string} : {}) }
}

/** Only an authenticated settings administrator can nominate their own account; callers cannot supply an ID. */
export function parseAdminVideoPostSettings(input: unknown, adminId: string): VideoPostSettings {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new VideoPolicyError('invalid_settings')
  const {pilotForCurrentAdmin, ...fields} = input as Record<string, unknown>
  if (Object.prototype.hasOwnProperty.call(fields, 'pilotUserId') || (pilotForCurrentAdmin !== undefined && typeof pilotForCurrentAdmin !== 'boolean')) {
    throw new VideoPolicyError('invalid_settings')
  }
  return parseVideoPostSettings(pilotForCurrentAdmin === true ? {...fields, pilotUserId: adminId} : fields)
}

/** A worker deployment must supply every resource bound. Admin settings can only tighten that envelope. */
export type VideoWorkerEnvelope = Omit<Policy, 'enabled' | 'maxDurationSeconds'>
export function resolveVideoPostPolicy(settings: VideoPostSettings, workerEnvelope: VideoWorkerEnvelope | null): Policy | null {
  const settingsValue = parseVideoPostSettings(settings)
  if (!workerEnvelope) return null
  const worker = parseVideoPolicy({
    ...workerEnvelope,
    enabled: settingsValue.enabled,
    maxDurationSeconds: settingsValue.maxDurationSeconds,
  })
  return {
    ...worker,
    maxBytes: Math.min(worker.maxBytes, settingsValue.maxBytes ?? worker.maxBytes),
    maxCount: Math.min(worker.maxCount, settingsValue.maxCount ?? worker.maxCount),
  }
}
