import { redirect } from 'next/navigation'
import { FeedbackCenter } from '@/app/feedback/FeedbackCenter'
import { getCurrentUser } from '@/lib/auth'

export const dynamic = 'force-dynamic'

export default async function FeedbackDetailPage({ params, searchParams }: { params: Promise<{ feedbackId: string }>; searchParams: Promise<{ focus?: string; notificationEntry?: string }> }) {
  const user = await getCurrentUser()
  if (!user) redirect('/login?redirect=%2Ffeedback')
  const { feedbackId } = await params
  const query = await searchParams
  const focusId = query.focus?.slice(0, 80)

  return (
    <>
      <FeedbackCenter initialFeedbackId={feedbackId} initialFocusId={focusId} initialNotificationEntry={query.notificationEntry === '1'} />
    </>
  )
}
