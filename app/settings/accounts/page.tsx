import { notFound, redirect } from 'next/navigation'
import { AccountSwitcherSettings } from '@/components/AccountSwitcherSettings'
import { getWebAccountAdminConfig } from '@/lib/web-account-admin-config'
import { getCurrentUser } from '@/lib/auth'
import { getWebAccountRequestActor, getWebAccountRecoveryView } from '@/lib/web-account-ingress'
import { isWebAccountRuntimeEnabled,isWebAccountSessionSupported } from '@/lib/web-account-runtime'

export const dynamic = 'force-dynamic'
export const metadata = { title: '切换账号' }

export default async function AccountSettingsPage() {
  if (!isWebAccountSessionSupported()) notFound()
  const recovery = getWebAccountRecoveryView()
  if (recovery) return <main className="site-page-main flat-page mx-auto w-full max-w-3xl min-w-0 px-4 py-6 sm:py-10">
    <section className="min-w-0 rounded-2xl bg-[var(--surface)] text-[var(--foreground)]">
      <AccountSwitcherSettings ownerId={null} uid={null} view={{ containerId: recovery.containerId, generation: String(recovery.generation) }} />
    </section>
  </main>
  const user = await getCurrentUser()
  if (!user) redirect('/login?next=%2Fsettings%2Faccounts')
  const actor = getWebAccountRequestActor()
  if(!actor&&(!isWebAccountRuntimeEnabled()||!(await getWebAccountAdminConfig()).config.enabled))notFound()
  if (actor && actor.userId !== user.id) notFound()
  const view = actor ? { containerId: actor.containerId, generation: String(actor.generation) } : null
  return <main className="site-page-main flat-page mx-auto w-full max-w-3xl min-w-0 px-4 py-6 sm:py-10">
    <section className="min-w-0 rounded-2xl bg-[var(--surface)] text-[var(--foreground)]">
      <AccountSwitcherSettings ownerId={user.id} uid={user.uid} view={view} />
    </section>
  </main>
}