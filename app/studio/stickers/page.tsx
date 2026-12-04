import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getCurrentUser } from '@/lib/auth'
import { StickerPackUploader } from '@/app/stickers/upload/StickerPackUploader'

export const dynamic = 'force-dynamic'

export default async function StudioStickersPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login?redirect=%2Fstudio%2Fstickers')
  return <main className="site-page-main flat-page mx-auto max-w-3xl space-y-5 px-4 pb-6 pt-20 sm:px-5 md:pt-8">
    <header><h1 className="text-3xl font-black">表情包制作及投稿</h1>
      <p className="mt-3 text-sm leading-7">请上传与陈奕迅相关的表情包。沿用现有投稿、审核和使用规则。</p></header>
    <p><Link href="/profile/stickers">我的表情包作品与审核进度</Link> · <Link href="/market?type=stickers">跳蚤市场 · 表情包</Link></p>
    <StickerPackUploader />
  </main>
}
