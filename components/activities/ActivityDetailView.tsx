import Link from 'next/link'
import { ImageViewer } from '@/components/ImageViewer'
import { ActivityShareButton } from '@/components/activities/ActivityShareButton'
import { ActivityBenefits } from '@/components/activities/ActivityBenefits'
import type { ActivityBenefit } from '@/lib/activity-benefits'
import { ActivityStatusBadge } from '@/components/activities/ActivityCard'
import { ActivityRegistrationButton } from '@/components/activities/ActivityRegistrationButton'
import { activityDateLabel, activityDateRangeLabel, activityTypeLabels, type ActivityView } from '@/lib/activity'
import type { ActivityRegistrationQuestionView, ActivityRegistrationState, ActivityRegistrationView } from '@/lib/activity-registration-shared'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { createActivityShareCardDescription, createActivityShareDescription, firstShareCardImageCandidate, shareCardImageCandidates } from '@/lib/share-metadata'
import { canonicalShareUrl, type ShareCardData } from '@/lib/share-card'
import { normalizeActionUrl } from '@/lib/url-safety'
import { ActivityLotteryPanel } from '@/components/activities/ActivityLotteryPanel'
import type { ActivityLotteryPublicView } from '@/lib/activity-lottery'
import { TopicActivityFormParticipation } from '@/components/activities/TopicActivityFormParticipation'
import { TopicActivityV2Panel } from '@/components/activities/TopicActivityV2Panel'
import { TopicActivityV2LotteryPublic } from '@/components/activities/TopicActivityV2LotteryPublic'

function topicActivityParticipationLabel(mode: ActivityView['participationMode']) {
  return mode === 'COMMENT' ? '评论审核' : mode === 'FORM' ? '先填表单后发评论审核' : '表单与评论，评论为最终凭证'
}

export function ActivityDetailView({ activity, preview = false, isAuthenticated = false, currentUserId, topicV2Enabled = false, initialRegistration = null, initialQuestions = [], initialRegistrationState, initialCanRegister, initialTopicParticipation = null, shareAuthor, lotteries = [], benefits = [] }: Readonly<{
  activity: ActivityView
  preview?: boolean
  isAuthenticated?: boolean
  currentUserId?: string
  topicV2Enabled?: boolean
  initialRegistration?: ActivityRegistrationView | null
  initialQuestions?: ActivityRegistrationQuestionView[]
  initialRegistrationState?: ActivityRegistrationState
  initialCanRegister?: boolean
  initialTopicParticipation?: Readonly<{
    status: 'NOT_PARTICIPATED' | 'PENDING' | 'APPROVED' | 'REJECTED'
    submissionCount: number
    approvedSubmissionCount: number
    pendingSubmissionCount: number
    rejectedSubmissionCount: number
    countedInActivity: boolean
    formSubmissionCount?: number
    rewardStatus: string
    rewardEligibleAt: string | null
    rewardGrantedAt: string | null
  }> | null
  shareAuthor?: Readonly<{ name: string; avatarUrl: string | null }>
  lotteries?: ActivityLotteryPublicView[]
  benefits?: ActivityBenefit[]
}>) {
  const originalCover = activity.bannerUrl || activity.coverUrl
  const cover = publicImageVariantUrl(originalCover, 'large')
  const isTopicActivity = activity.type === 'TOPIC_ACTIVITY'
  const onlineUrl = activity.onlineUrl ? normalizeActionUrl(activity.onlineUrl) : null
  const shareTime = activity.startsAt ? `${activityDateLabel(activity.startsAt)}${activity.endsAt ? ` — ${activityDateLabel(activity.endsAt)}` : ''}` : ''
  const shareLocation = [activity.locationName, activity.locationAddress].filter(Boolean).join('，')
  const shareCardImage = firstShareCardImageCandidate([{ url: activity.bannerUrl }, { url: activity.coverUrl }])
  const shareCardImages = shareCardImageCandidates([{ url: activity.bannerUrl }, { url: activity.coverUrl }])
  const shareCardData: ShareCardData = {
    type: 'activity',
    contentId: activity.id,
    title: activity.title,
    description: createActivityShareCardDescription(activity),
    image: shareCardImage?.url || null,
    imageCandidates: shareCardImages,
    url: canonicalShareUrl(`/activities/${activity.id}`),
    author: shareAuthor?.name || activity.organizer || '私家E院',
    authorAvatar: shareAuthor?.avatarUrl || null,
    date: activity.publishedAt ? activityDateLabel(activity.publishedAt) : activityDateLabel(activity.createdAt),
    meta: [
      ...(shareTime ? [{ label: '活动时间', value: shareTime }] : []),
      ...(shareLocation ? [{ label: '活动地点', value: shareLocation }] : []),
    ],
  }
  const hasStandardLottery = !preview && !isTopicActivity && lotteries.length > 0
    && (activity.status !== 'CANCELLED' || lotteries.some((lottery) => lottery.status === 'DRAWN'))
  const hasDescription = Boolean(activity.description?.trim())
  return (
    <article className={preview ? "overflow-hidden rounded-2xl bg-[var(--surface-elevated)] text-[var(--foreground)]" : "activity-detail-editorial text-[var(--foreground)]"}>
      {!preview ? <div className="activity-detail-topbar flex flex-wrap items-center justify-between gap-3 py-2"><Link href="/activities" className="inline-flex min-h-10 items-center text-sm font-semibold text-[var(--foreground-muted)] hover:text-[var(--primary)]">← 返回活动中心</Link><ActivityShareButton data={shareCardData} title={activity.title} text={createActivityShareDescription(activity)} /></div> : null}
      <div className={preview ? 'min-w-0' : 'activity-detail-layout'}>
        <div className={preview ? 'p-4 sm:p-7' : 'activity-detail-sections'}>
          <div className={preview ? 'min-w-0' : 'activity-detail-overview'} data-has-cover={Boolean(cover)}>
          <div className="activity-detail-poster">
            {cover ? <div className="activity-detail-cover"><ImageViewer src={originalCover || cover} previewSrc={cover} originalUrl={originalCover} buttonClassName="block w-full" alt={`${activity.title}活动海报`} imageClassName="activity-detail-cover-image block w-full object-contain" loading={preview ? 'lazy' : 'eager'} /></div> : null}
          </div>
          <div className="activity-detail-main">
          <div className="flex flex-wrap items-center gap-2"><ActivityStatusBadge activity={activity} /><span className="text-xs font-black text-[var(--foreground-muted)]">{activityTypeLabels[activity.type]}</span></div>
          <h1 className="activity-detail-title break-words font-black text-[var(--foreground)]">{activity.title}</h1>
          {activity.subtitle ? <p className="mt-2 break-words text-sm leading-relaxed text-[var(--foreground-muted)] sm:text-base">{activity.subtitle}</p> : null}
          <div className="activity-detail-facts min-w-0 break-words text-sm leading-6 text-[var(--foreground-muted)]">
            {activity.startsAt ? <p>活动时间：{activityDateRangeLabel(activity.startsAt, activity.endsAt, true)}</p> : null}
            {activity.registrationStartAt || activity.registrationEndAt ? <details className='min-w-0'><summary className='cursor-pointer'>{initialRegistrationState === 'NOT_STARTED' && activity.registrationStartAt ? '开放报名：'+activityDateLabel(activity.registrationStartAt) : activity.registrationEndAt ? '报名截止：'+activityDateLabel(activity.registrationEndAt) : '报名时间'}</summary><p className='mt-1 text-xs'>{activity.registrationStartAt ? activityDateRangeLabel(activity.registrationStartAt, activity.registrationEndAt) : '不限开始时间 · '+activityDateLabel(activity.registrationEndAt)}</p></details> : null}
            {activity.locationName ? <p>活动地点：{activity.locationName}</p> : null}
            {activity.locationAddress ? <p>详细地址：{activity.locationAddress}</p> : null}
            {onlineUrl ? <p>线上链接：<a href={onlineUrl} target="_blank" rel="noreferrer" className="text-[var(--primary)] underline decoration-sky-300 underline-offset-4">打开活动链接</a></p> : null}
            {activity.organizer ? <p>主办方：{activity.organizer}</p> : null}
            {activity.contactInfo ? <p>联系方式：{activity.contactInfo}</p> : null}
          </div>
          </div>
          {!preview ? <aside className="activity-detail-aside min-w-0 self-start">{isTopicActivity ? <section className="space-y-4">{topicV2Enabled ? <p className="text-sm">请在下方活动模块参与；固定奖励、平台奖励和限定勋章按各自规则独立记录。</p> : <><div><p className="text-xs font-black tracking-[0.16em] text-[var(--primary)]">话题活动</p><h2 className="mt-1 text-xl font-black">参与方式</h2><p className="mt-2 text-sm font-black text-[var(--foreground)]">{topicActivityParticipationLabel(activity.participationMode)}</p><p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-[var(--foreground-muted)]">{activity.participationRule || '在活动主帖下发布一级评论参与。'}</p></div><div className="border-t border-[var(--border)] pt-4"><p className="text-sm font-black">活动奖励</p><p className="mt-2 text-sm leading-6 text-[var(--foreground-muted)]">{[activity.rewardPoints ? `${activity.rewardPoints} 挂号费` : null, activity.rewardBadgeCount ? `${activity.rewardBadgeCount} 枚指定勋章` : null].filter(Boolean).join('、') || '本活动暂无额外奖励'}</p><p className="mt-1 text-xs text-[var(--foreground-muted)]">{activity.rewardGrantMode === 'SCHEDULED' ? `统一发放：${activity.rewardGrantAt ? activityDateLabel(activity.rewardGrantAt) : '待定'}` : '审核通过后发放'}</p></div>{activity.activityPostId ? <Link href={`/posts/${activity.activityPostId}`} className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-[var(--border-strong)] px-4 text-sm font-black text-[var(--foreground)]">去活动讨论</Link> : null}</>}</section> : <ActivityRegistrationButton activity={activity} isAuthenticated={isAuthenticated} initialRegistration={initialRegistration} questions={initialQuestions} initialRegistrationCount={activity.signupCount} initialRegistrationState={initialRegistrationState} initialCanRegister={initialCanRegister} />}
          </aside> : null}
          </div>
          {!preview && (hasDescription || hasStandardLottery) ? <nav aria-label="活动内容导航" className="activity-detail-jumps">
            {hasDescription ? <a href={`#activity-description-${activity.id}`}>活动详情</a> : null}
            {hasStandardLottery ? <a href="#activity-lottery">活动抽奖</a> : null}
          </nav> : null}
          <div className={preview ? 'min-w-0' : 'activity-detail-content'} data-has-story={hasDescription || Boolean(activity.topics?.length) || Boolean(isTopicActivity && !topicV2Enabled && initialTopicParticipation)} data-has-lottery={hasStandardLottery} data-has-rail={hasStandardLottery || (!preview && (benefits.length > 0 || Boolean(activity.linkedMaterial)))}>
          <div className="activity-detail-lower">
          {isTopicActivity && !topicV2Enabled && initialTopicParticipation ? <section aria-labelledby={`activity-topic-participation-${activity.id}`} className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"><h2 id={`activity-topic-participation-${activity.id}`} className="text-lg font-black">我的参与</h2><p className="mt-2 text-sm font-bold">{initialTopicParticipation.submissionCount > 0 ? (initialTopicParticipation.status === 'APPROVED' ? '已通过' : initialTopicParticipation.status === 'REJECTED' ? '未通过' : initialTopicParticipation.status === 'PENDING' ? '待审核' : '尚未参与') : '尚未提交参与评论'}</p><p className="mt-1 text-xs text-[var(--foreground-muted)]">{initialTopicParticipation.submissionCount > 0 ? `参与评论 ${initialTopicParticipation.submissionCount} 条 · 通过 ${initialTopicParticipation.approvedSubmissionCount} 条` : '参与评论 0 条'}{typeof initialTopicParticipation.formSubmissionCount === 'number' ? ` · 表单提交 ${initialTopicParticipation.formSubmissionCount} 条` : ''}{initialTopicParticipation.countedInActivity ? ' · 活动累计已计 1 次' : ''}</p><p className="mt-1 text-xs text-[var(--foreground-muted)]">奖励：{initialTopicParticipation.rewardStatus === 'GRANTED' ? '已发放' : initialTopicParticipation.rewardStatus === 'PENDING' ? '待发放' : initialTopicParticipation.rewardStatus === 'FAILED' || initialTopicParticipation.rewardStatus === 'PARTIAL' ? '发放处理中' : initialTopicParticipation.rewardStatus === 'CANCELLED' ? '已取消' : initialTopicParticipation.rewardStatus === 'NOT_ELIGIBLE' ? '无奖励资格' : '尚未获得奖励资格'}</p></section> : null}
          {hasDescription ? <section aria-labelledby={`activity-description-${activity.id}`} className="activity-detail-story">
            <h2 id={`activity-description-${activity.id}`} className="text-xl font-black text-[var(--foreground)]">活动详情</h2>
            <div className="mt-4 whitespace-pre-wrap break-words text-[15px] leading-8 text-[var(--foreground)]">{activity.description || '暂无活动说明。'}</div>
          </section> : null}
          {activity.topics?.length ? <section aria-labelledby={`activity-topics-${activity.id}`} className="mt-7 border-t border-[var(--border)] pt-5"><h2 id={`activity-topics-${activity.id}`} className="text-lg font-black text-[var(--foreground)]">大家都在聊</h2><div className="mt-3 flex flex-wrap gap-x-4 gap-y-2">{activity.topics.map((topic) => <Link key={topic.id} href={`/topics/${encodeURIComponent(topic.id)}`} className="text-sm font-black text-[var(--primary)] underline underline-offset-4">#{topic.name}</Link>)}</div></section> : null}
          </div>
          <div className="activity-detail-rail">
          {hasStandardLottery ? <div id="activity-lottery" className="activity-detail-lottery min-w-0"><ActivityLotteryPanel lotteries={lotteries} isRegistered={initialRegistration?.status === 'ACTIVE'} /></div> : null}
          {!preview && (benefits.length > 0 || activity.linkedMaterial) ? <div className="activity-detail-benefits min-w-0 space-y-4"><ActivityBenefits items={benefits} />
          {activity.linkedMaterial ? <section className="border-t border-[var(--border)] pt-3 text-sm"><h2 className="font-semibold">报名福利</h2><p className="mt-1 break-words">{activity.linkedMaterial.title} ×1</p><p className="mt-1 text-xs leading-relaxed text-[var(--foreground-muted)]">报名成功后自动兑换；现场活动签到时同步完成物料核销，无需重复扫码。</p></section> : null}
          </div> : null}
          </div>
          </div>
          {isTopicActivity && activity.participationMode !== 'COMMENT' && !preview ? <div data-activity-extra className="w-full min-w-0 max-w-full"><TopicActivityFormParticipation activityId={activity.id} activityPostId={activity.activityPostId} isAuthenticated={isAuthenticated} /></div> : null}
          {isTopicActivity && !preview ? <div data-activity-extra className="w-full min-w-0 max-w-full"><TopicActivityV2Panel activityId={activity.id} isAuthenticated={isAuthenticated} currentUserId={currentUserId} /></div> : null}
          {isTopicActivity && !preview ? <div data-activity-extra className="w-full min-w-0 max-w-full"><TopicActivityV2LotteryPublic activityId={activity.id} isAuthenticated={isAuthenticated} /></div> : null}
        </div>
      </div>
    </article>
  )
}
