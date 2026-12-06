import { redirect } from 'next/navigation'
import { UserPrivacySettingsForm } from '@/components/UserPrivacySettingsForm'
import { getCurrentUser } from '@/lib/auth'
import { DEFAULT_USER_PRIVACY_SETTINGS, getUserPrivacySettings } from '@/lib/user-privacy'

export const dynamic = 'force-dynamic'

export default async function PrivacySettingsPage() {
  const session = await getCurrentUser()
  if (!session) redirect('/login?redirect=%2Fsettings%2Fprivacy')

  let settings = DEFAULT_USER_PRIVACY_SETTINGS
  try {
    settings = await getUserPrivacySettings(session.id)
  } catch (error) {
    console.error('[user-privacy.page.read]', { userId: session.id, error })
  }

  return <main className="site-page-main flat-page mx-auto w-full max-w-3xl min-w-0 px-4 py-6 sm:px-6 sm:py-10">
    <section className="min-w-0 rounded-2xl bg-[var(--surface)] p-4 sm:p-7">
      <p className="text-xs font-semibold text-[var(--primary)]">个人主页</p>
      <h1 className="mt-2 break-words text-2xl font-semibold text-[var(--foreground)]">隐私设置</h1>
      <p className="mt-3 break-words text-sm leading-6 text-[var(--foreground-muted)]">控制其他用户访问你的个人主页时可以看到哪些内容。</p>
      <UserPrivacySettingsForm initialSettings={settings} />
    </section>
  </main>
}
