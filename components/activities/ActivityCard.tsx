import Link from 'next/link'
import { activityDateRangeLabel, activityStatusLabel, activityTypeLabels, type ActivityView } from '@/lib/activity'
import { getActivityRegistrationState } from '@/lib/activity-registration-shared'
import { publicImageVariantUrl } from '@/lib/image-variants'

const statusClasses = {
  DRAFT: 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground-muted)]',
  UPCOMING: 'border-[color-mix(in_srgb,var(--primary)_40%,var(--border))] bg-[color-mix(in_srgb,var(--primary)_12%,var(--surface))] text-[var(--primary)]',
  ONGOING: 'border-[color-mix(in_srgb,var(--success)_40%,var(--border))] bg-[color-mix(in_srgb,var(--success)_12%,var(--surface))] text-[var(--success)]',
  ENDED: 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground-muted)]',
  CANCELLED: 'border-[color-mix(in_srgb,var(--danger)_40%,var(--border))] bg-[color-mix(in_srgb,var(--danger)_12%,var(--surface))] text-[var(--danger)]',
} as const

export function ActivityStatusBadge({ activity }: Readonly<{ activity: Pick<ActivityView, 'displayStatus'> }>) {
  return <span className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusClasses[activity.displayStatus]}`}>{activityStatusLabel(activity.displayStatus)}</span>
}

export function ActivityCard({ activity, href = `/activities/${activity.id}`, participation, onNavigate }: Readonly<{
  activity: ActivityView
  href?: string
  onNavigate?: () => void
  participation?: Readonly<{ status: string; rewardStatus: string }>
}>) {
  const cover = publicImageVariantUrl(activity.coverUrl || activity.bannerUrl, 'card')
  const isTopicActivity = activity.type === 'TOPIC_ACTIVITY'
  const registration = !isTopicActivity && ['UPCOMING', 'ONGOING'].includes(activity.displayStatus) ? getActivityRegistrationState(activity, activity.signupCount) : null
  const material = activity.linkedMaterial
  const materialBlocked = Boolean(material && (material.stockRemaining < 1 || material.status !== 'PUBLISHED'))
  const isOpen = Boolean(registration?.canRegister && !materialBlocked)
  const registrationLabel = registration?.canRegister && materialBlocked
    ? material && material.stockRemaining < 1 ? '活动物料已兑换完' : '活动物料暂不可用'
    : registration ? ({ AVAILABLE: '报名中', NOT_STARTED: '即将开放报名', CLOSED: '报名已截止', FULL: '名额已满', ENDED: null, CANCELLED: null })[registration.state] : null
  const participationLabel = participation?.status === 'APPROVED' ? '已通过' : participation?.status === 'PENDING' ? '待审核' : participation?.status === 'REJECTED' ? '未通过' : null
  const rewardLabel = participation?.rewardStatus === 'GRANTED' ? '奖励已发放' : participation?.rewardStatus === 'PENDING' ? '奖励待发放' : null
  return (
    <Link href={href} onNavigate={onNavigate} className="activity-discovery-card group flex min-w-0 gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--primary)] sm:gap-4 sm:p-3">
      <div className="relative aspect-[3/4] w-[clamp(4.75rem,23vw,7.75rem)] shrink-0 self-start overflow-hidden rounded-xl bg-[var(--surface-subtle)]">
        {cover ? <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={cover} alt={`${activity.title}活动封面`} className="absolute inset-0 h-full w-full object-cover" loading="lazy" />
        </> : <div className="absolute inset-0 flex items-center justify-center text-3xl font-black text-[var(--foreground-muted)]">E</div>}
      </div>
      <div className="flex min-w-0 flex-1 flex-col py-0.5 pr-1 sm:py-1">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5"><ActivityStatusBadge activity={activity} /><span className="truncate text-[11px] font-black text-[var(--foreground-muted)]">{activity.suggestionMode?'建议话题':activityTypeLabels[activity.type]}</span>{activity.isFeatured ? <span className="text-[11px] font-black text-[var(--warning)]">精选</span> : null}{activity.pinToPlaza && activity.displayStatus !== 'ENDED' && activity.displayStatus !== 'CANCELLED' ? <span className="text-[11px] font-black text-[var(--primary)]">广场置顶</span> : null}</div>
        <h2 className="mt-1.5 break-words text-[15px] font-extrabold leading-tight text-[var(--foreground)] sm:text-lg">{activity.title}</h2>
        {activity.subtitle ? <p className="mt-1 line-clamp-1 text-xs text-[var(--foreground-muted)]">{activity.subtitle}</p> : null}
        <div className="mt-1.5 space-y-0.5 text-xs leading-[1.4] text-[var(--foreground-muted)]">
          {activity.startsAt ? <p className='break-words'>{activityDateRangeLabel(activity.startsAt, activity.endsAt)}</p> : null}
          {activity.locationName ? <p className="break-words">地点：{activity.locationName}</p> : null}
          {isTopicActivity ? <>
            {activity.suggestionMode?<p>{activity.suggestionAccepting?'长期征集 · 可重复投稿':'长期征集 · 暂停投稿'}</p>:null}
            {participationLabel ? <p>{participationLabel}{rewardLabel ? ` · ${rewardLabel}` : ''}</p> : null}
          </> : <p>{activity.signupLimit !== null && activity.signupLimit > 0 ? `报名：${activity.signupCount}/${activity.signupLimit}` : `报名：${activity.signupCount}人`}</p>}
        </div>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 pt-2 text-xs font-semibold">{registrationLabel ? <span className={isOpen ? "text-[var(--success)]" : "text-[var(--foreground-muted)]"}>{registrationLabel}</span> : null}<span className="ml-auto text-[var(--primary)]">{isOpen ? "查看报名 →" : "查看 →"}</span></div>
      </div>
    </Link>
  )
}
