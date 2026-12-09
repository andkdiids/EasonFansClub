export const adminUserMatchFields = ['UID', 'USER_ID', 'LOGIN', 'NICKNAME', 'PHONE', 'EMAIL', 'DISPLAY_NAME'] as const
export type AdminUserMatchField = typeof adminUserMatchFields[number]
export type AdminUserSearchMatch = { field: AdminUserMatchField; mode: 'EXACT' | 'PREFIX' | 'CONTAINS' }
export const adminUserMatchLabels: Record<AdminUserMatchField, string> = {
  UID: 'UID', USER_ID: '用户 ID', LOGIN: '登录账号', NICKNAME: '昵称',
  PHONE: '手机号码', EMAIL: '邮箱', DISPLAY_NAME: '显示名称',
}

export function adminUserExactUid(query: string): number | null {
  const match = query.trim().match(/^(?:uid\s*[:：]?\s*)?(\d+)$/i)
  if (!match) return null
  const numeric = Number(match[1])
  return Number.isInteger(numeric) && numeric > 0 && numeric <= 2_147_483_647 ? numeric : null
}

export function escapeAdminUserSearchLike(query: string) {
  // Explicit SQL ESCAPE '!' behaves the same with or without MySQL NO_BACKSLASH_ESCAPES.
  return query.replace(/[!%_]/g, (character) => '!' + character)
}
