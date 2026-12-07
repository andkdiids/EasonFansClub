import type { ReactNode } from 'react'
import { BadgeCenterShell } from '@/components/BadgeCenterShell'
import { getCurrentUser } from '@/lib/auth'

export default async function BadgeLayout({ children }: { children: ReactNode }) {
  const viewer = await getCurrentUser()
  return <BadgeCenterShell scope={viewer ? 'user:' + viewer.id : 'anonymous'}>{children}</BadgeCenterShell>
}
