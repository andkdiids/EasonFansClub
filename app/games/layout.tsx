import type { ReactNode } from 'react'
import { EntertainmentThemeRoute } from '@/components/games/EntertainmentThemeRoute'

export default function GamesLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <EntertainmentThemeRoute route="games">{children}</EntertainmentThemeRoute>
}
