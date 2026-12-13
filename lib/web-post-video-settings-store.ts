import { adminAuditOperations, createAdminActionAudit } from '@/lib/admin-audit'
import { prisma } from '@/lib/prisma'
import { DEFAULT_VIDEO_POST_SETTINGS, parseVideoPostSettings, type VideoPostSettings } from '@/lib/web-post-video-settings'

const key = 'media.webPostVideo'
const label = '视频发布设置'

export async function getVideoPostSettings(): Promise<VideoPostSettings> {
  const row = await prisma.siteSetting.findUnique({ where: { key }, select: { value: true } })
  return row ? parseVideoPostSettings(JSON.parse(row.value)) : DEFAULT_VIDEO_POST_SETTINGS
}

export async function saveVideoPostSettings(input: unknown, adminId: string): Promise<VideoPostSettings> {
  const after = parseVideoPostSettings(input)
  const fields = { value: JSON.stringify(after), valueType: 'JSON' as const, group: 'media', label }
  // Serializable keeps the audit's before-image aligned with concurrent administrator updates.
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        const row = await tx.siteSetting.findUnique({ where: { key }, select: { value: true } })
        let before: VideoPostSettings | null = null
        let previousValueInvalid = false
        if (row) {
          try { before = parseVideoPostSettings(JSON.parse(row.value)) }
          catch { previousValueInvalid = true }
        }
        await tx.siteSetting.upsert({ where: { key }, update: fields, create: { key, ...fields } })
        await createAdminActionAudit(tx, {
          operatorId: adminId,
          action: 'UPDATE_SETTING',
          operationType: adminAuditOperations.WEB_POST_VIDEO_SETTINGS_UPDATED,
          targetType: 'WEB_POST_VIDEO_SETTINGS',
          targetId: key,
          targetTitle: label,
          metadata: { before: before ? { ...before } : null, after: { ...after }, previousValueInvalid },
        })
        return after
      }, { isolationLevel: 'Serializable' })
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null
      if (attempt >= 2 || (code !== 'P2034' && code !== 'P2002')) throw error
    }
  }
}
