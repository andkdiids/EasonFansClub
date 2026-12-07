/**
 * 每日处方款式：只影响 Web 展示与导出，不改变处方数据、编号或奖励。
 * 该文件不依赖 Prisma，可安全用于客户端组件。
 */
export const DAILY_PRESCRIPTION_THEMES = ['CLASSIC', 'CLINIC_MINIMAL'] as const

export type DailyPrescriptionTheme = (typeof DAILY_PRESCRIPTION_THEMES)[number]

export const DEFAULT_DAILY_PRESCRIPTION_THEME: DailyPrescriptionTheme = 'CLASSIC'

export const DAILY_PRESCRIPTION_THEME_META: Readonly<Record<DailyPrescriptionTheme, Readonly<{
  id: DailyPrescriptionTheme
  name: string
  summary: string
}>>> = Object.freeze({
  CLASSIC: {
    id: 'CLASSIC',
    name: '标准版',
    summary: '现有封套设计，保留原有配色与装饰。',
  },
  CLINIC_MINIMAL: {
    id: 'CLINIC_MINIMAL',
    name: '简洁版',
    summary: '纯白纸张、黑色油墨印刷，宋体排版，只留必要分隔线。',
  },
})

export function isDailyPrescriptionTheme(value: unknown): value is DailyPrescriptionTheme {
  return typeof value === 'string' && (DAILY_PRESCRIPTION_THEMES as readonly string[]).includes(value)
}

export function normalizeDailyPrescriptionTheme(value: unknown): DailyPrescriptionTheme | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toUpperCase()
  return isDailyPrescriptionTheme(normalized) ? normalized : null
}

/** 未知或异常输入一律回退标准版，保证历史用户与 App 端表现不变。 */
export function resolveDailyPrescriptionTheme(value: unknown): DailyPrescriptionTheme {
  return normalizeDailyPrescriptionTheme(value) ?? DEFAULT_DAILY_PRESCRIPTION_THEME
}
