import { requireAdminPage } from '@/components/AdminAccess'
import { prisma } from '@/lib/prisma'
import { profileImageUrl } from '@/lib/images'
import { avatarFrameAdminSelect, serializeAdminAvatarFrame } from '@/lib/avatar-frame-admin'
import { getAvatarFrameAdminStats } from '@/lib/avatar-frame-service'
import { AvatarFrameManager } from './AvatarFrameManager'
import { AvatarFrameSeriesManager } from './AvatarFrameSeriesManager'
import { readAvatarFrameSeries } from '@/lib/avatar-frame-series'

export const dynamic = 'force-dynamic'

export const metadata = { title: '头像框管理' }

export default async function AvatarFramesAdminPage() {
  const user = await requireAdminPage('/admin/avatar-frames', 'avatar_frame_manage')
  const frames = await prisma.avatarFrame.findMany({
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
    select: avatarFrameAdminSelect,
  })
  const [stats, series] = await Promise.all([getAvatarFrameAdminStats(frames.map((frame) => frame.id)), readAvatarFrameSeries()])
  const admin = await prisma.user.findUnique({ where: { id: user.id }, select: { avatarUrl: true, uid: true } })

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-5">
      <AvatarFrameSeriesManager initialSeries={series} frames={frames.map(frame=>serializeAdminAvatarFrame(frame,stats[frame.id]))}/>
      <AvatarFrameManager
        pngOverlayUploads={process.env.AVATAR_FRAME_EFFECT_PNG_UPLOAD === '1'}
        initialFrames={frames.map((frame) => serializeAdminAvatarFrame(frame, stats[frame.id]))}
        avatarUrl={profileImageUrl(admin?.avatarUrl ?? null)}
        avatarFallback={admin ? String(admin.uid).padStart(5, '0').slice(0, 1) : 'E'}
      />
    </main>
  )
}
