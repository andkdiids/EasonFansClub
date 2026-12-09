import type { ReactNode } from 'react'
import { getCurrentUser } from '@/lib/auth'
import type { EntertainmentTheme } from '@/lib/entertainment-theme'
import { readEntertainmentTheme } from '@/lib/entertainment-theme-server'
import { EntertainmentThemeFrame } from './EntertainmentThemeFrame'

export async function EntertainmentThemeRoute({ children, route }: Readonly<{ children: ReactNode; route: 'games' | 'legacy' }>) {
  const user = await getCurrentUser().catch(() => null)
  let initialTheme: EntertainmentTheme = null
  if (user) {
    try { initialTheme = await readEntertainmentTheme(user.id) }
    catch { /* Rendering a game is independent of availability of optional preferences. */ }
  }
  return <EntertainmentThemeFrame viewerId={user?.id ?? null} initialTheme={initialTheme} route={route}>{children}</EntertainmentThemeFrame>
}
