import Link from 'next/link'
import { requireAdminPage } from '@/components/AdminAccess'
import { parseReviewStatus } from '@/lib/review-center'
import { ReviewCenter } from './ReviewCenter'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { PostVideoSettingsPanel } from './PostVideoSettingsPanel'

export const dynamic = 'force-dynamic'

export default async function AdminReviewCenterPage({ searchParams }: { searchParams: Promise<{ type?: string | string[]; status?: string | string[]; targetId?: string | string[]; sourceId?: string | string[]; reviewId?: string | string[]; focus?: string | string[] }> }) {
  const admin = await requireAdminPage('/admin/review')
  const canViewVoiceReports=process.env.VOICE_COMMENT_RUNTIME_ENABLED==='1'&&await hasAdminPermission(admin,'voice_review')
  const canViewVideoQueue = await hasAdminPermission(admin, 'post_manage')
  const canEditVideoSettings = await hasAdminPermission(admin, 'site_config_manage')
  const params = await searchParams
  const rawType = Array.isArray(params.type) ? params.type[0] : params.type
  const rawStatus = Array.isArray(params.status) ? params.status[0] : params.status
  const rawTargetId = Array.isArray(params.targetId) ? params.targetId[0] : params.targetId
  const rawSourceId = Array.isArray(params.sourceId) ? params.sourceId[0] : params.sourceId
  const rawReviewId = Array.isArray(params.reviewId) ? params.reviewId[0] : params.reviewId
  const rawFocus = Array.isArray(params.focus) ? params.focus[0] : params.focus
  return <>
    {canEditVideoSettings && <PostVideoSettingsPanel />}
    {canViewVideoQueue && <Link href="/admin/review/videos" prefetch={false} className="mb-3 inline-block rounded border border-sky-200 px-3 py-2 text-sm font-semibold text-brand-700">视频处理记录</Link>}
    {canViewVoiceReports?<Link href="/admin/voice-comments/reports" prefetch={false} className="mb-3 inline-block rounded border border-sky-200 px-3 py-2 text-sm font-semibold text-brand-700">語音舉報</Link>:null}
    <ReviewCenter initialType={rawType || 'ALL'} initialStatus={parseReviewStatus(rawStatus)} initialTargetId={rawTargetId || rawSourceId || rawReviewId || rawFocus || ''} />
  </>
}
