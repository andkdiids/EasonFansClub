import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { parseCalendarDate } from '@/lib/calendar-date'
import { getTodayArchiveEventRecords } from '@/lib/today-events'
import { TodayPageClient } from './TodayPageClient'

export const dynamic = 'force-dynamic'

export default async function TodayPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login?redirect=%2Ftoday')
  const now = new Date()
  const { year, month, day } = parseCalendarDate(now)
  const initialEvents = await getTodayArchiveEventRecords(now)
  return <TodayPageClient month={month} day={day} year={year} initialEvents={initialEvents} />
}
