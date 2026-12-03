import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { profileImageUrl } from '@/lib/images'
import { getAvatarFrameCollection } from '@/lib/avatar-frame-service'
import { AvatarFrameCollection } from './AvatarFrameCollection'

export const dynamic = 'force-dynamic'

export const metadata = { title: '我的头像框' }

export default async function AvatarFrameCollectionPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const now = new Date()
  const [{ items, equippedRecordId }, profile] = await Promise.all([
    getAvatarFrameCollection(user.id, now),
    prisma.user.findUnique({ where: { id: user.id }, select: { avatarUrl: true, uid: true, nickname: true } }),
  ])

  return (
    <main className="site-page-main flat-page avatar-frame-page mx-auto w-full max-w-5xl px-4 py-6" data-avatar-frame-page="true">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black">我的头像框</h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">共 {items.length} 款。头像框只改变头像外观，不影响头像本身与账号资料。</p>
        </div>
        <Link href="/profile" className="rounded-full border border-slate-200 px-3 py-1.5 text-xs font-bold dark:border-slate-700">返回个人主页</Link>
      </header>

      <AvatarFrameCollection
        initialFrames={items}
        initialEquippedRecordId={equippedRecordId}
        avatarUrl={profileImageUrl(profile?.avatarUrl ?? null)}
        avatarFallback={profile ? String(profile.uid).padStart(5, '0').slice(0, 1) : 'E'}
        serverTime={now.toISOString()}
      />
    </main>
  )
}
