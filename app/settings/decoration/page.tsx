import { getCurrentUser } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { DecorationSettings } from '@/components/decorations/DecorationSettings'
export const dynamic = 'force-dynamic'
export default async function DecorationSettingsPage() {
  if (!await getCurrentUser()) redirect('/login?redirect=%2Fsettings%2Fdecoration')
  return <DecorationSettings />
}
