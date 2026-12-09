import type { ReactNode } from 'react'
import { EntertainmentThemeRoute } from '@/components/games/EntertainmentThemeRoute'

export default function LegacyLeaderboardLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <EntertainmentThemeRoute route="legacy">{children}</EntertainmentThemeRoute>
}
