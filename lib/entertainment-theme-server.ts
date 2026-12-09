import { prisma } from '@/lib/prisma'
import { parseEntertainmentTheme, type EntertainmentTheme } from '@/lib/entertainment-theme'

const select = { entertainmentTheme: true } as const

export async function readEntertainmentTheme(userId: string): Promise<EntertainmentTheme> {
  const result = await prisma.userDisplayPreference.findUnique({ where: { userId }, select })
  return parseEntertainmentTheme(result?.entertainmentTheme) ?? null
}

export async function saveEntertainmentTheme(userId: string, theme: EntertainmentTheme): Promise<EntertainmentTheme> {
  const result = await prisma.userDisplayPreference.upsert({
    where: { userId }, create: { userId, entertainmentTheme: theme }, update: { entertainmentTheme: theme }, select,
  })
  return parseEntertainmentTheme(result.entertainmentTheme) ?? null
}
