import { prisma } from '@/lib/prisma'
import {
  DEFAULT_DAILY_PRESCRIPTION_THEME,
  normalizeDailyPrescriptionTheme,
  type DailyPrescriptionTheme,
} from '@/lib/daily-prescription-theme'

const THEME_SELECT = { dailyPrescriptionTheme: true } as const

/**
 * 读取账户默认款式。任何异常（未登录之外的数据库错误、缺失记录）都安全回退标准版，
 * 保证处方页与历史处方架不因偏好读取失败而不可用。
 */
export async function getUserDailyPrescriptionTheme(userId: string): Promise<DailyPrescriptionTheme> {
  try {
    const preference = await prisma.userDisplayPreference.findUnique({
      where: { userId },
      select: THEME_SELECT,
    })
    return normalizeDailyPrescriptionTheme(preference?.dailyPrescriptionTheme) ?? DEFAULT_DAILY_PRESCRIPTION_THEME
  } catch (error) {
    console.error('[daily-prescription-theme.read]', { userId, error })
    return DEFAULT_DAILY_PRESCRIPTION_THEME
  }
}

/** 只写本人偏好；不触碰处方记录、编号或奖励流水。 */
export async function saveUserDailyPrescriptionTheme(
  userId: string,
  theme: DailyPrescriptionTheme,
): Promise<DailyPrescriptionTheme> {
  const saved = await prisma.userDisplayPreference.upsert({
    where: { userId },
    update: { dailyPrescriptionTheme: theme },
    create: { userId, dailyPrescriptionTheme: theme },
    select: THEME_SELECT,
  })
  return normalizeDailyPrescriptionTheme(saved.dailyPrescriptionTheme) ?? DEFAULT_DAILY_PRESCRIPTION_THEME
}
