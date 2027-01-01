import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import type { Prisma } from '@prisma/client'
import { ActivityDetailView } from '@/components/activities/ActivityDetailView'
import { TopicActivityV2Panel } from '@/components/activities/TopicActivityV2Panel'
import { SuggestionTopicPublic } from '@/components/activities/SuggestionTopicPublic'
import { topicSuggestionEnabled,visibleSuggestionActivities } from '@/lib/topic-suggestion-visibility'
import { AnnualMemoirEntry } from '@/components/activities/AnnualMemoirEntry'
import { readMemoirEntry, visibleMemoirActivities } from '@/lib/annual-memoir-entry'
import { ActivityViewCounter } from '@/components/activities/ActivityViewCounter'
import { getCurrentUser } from '@/lib/auth'
import { activitySelect, serializeActivityRow } from '@/lib/activity-data'
import { activityRegistrationSelect, getActivityRegistrationQuestions, getActivityRegistrationState, serializeActivityRegistration } from '@/lib/activity-registration'
import { prisma } from '@/lib/prisma'
import { readActivityBenefits } from '@/lib/activity-benefits'
import { buildActivityMetadata, firstAbsoluteMetadataImageUrl, metadataImageVariantUrl } from '@/lib/share-metadata'
import { getPublicUserDisplayName } from '@/lib/friend-remarks'
import { profileImageUrl } from '@/lib/images'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { getPublicActivityLotteries } from '@/lib/activity-lottery'
import { resolveTopicSubmissionStatus } from '@/lib/topic-activity'
import { readTopicActivityV2Program } from '@/lib/topic-activity-v2-config'

export const dynamic = 'force-dynamic'

const activityMetadataSelect = {
  title: true,
  description: true,
  startsAt: true,
  endsAt: true,
  locationName: true,
  locationAddress: true,
  coverUrl: true,
  bannerUrl: true,
} satisfies Prisma.ActivitySelect

const activityCreatorSelect = {
  nickname: true,
  nicknameModerationStatus: true,
  nicknameViolationDisplay: true,
  status: true,
  isDeleted: true,
  avatarUrl: true,
  Profile: { select: { avatarUrl: true } },
} satisfies Prisma.UserSelect

export async function generateMetadata({ params }: Readonly<{ params: Promise<{ activityId: string }> }>): Promise<Metadata> {
  const { activityId } = await params
  try {
    const activity = await prisma.activity.findFirst({
      where: { id: activityId, status: { in: ['PUBLISHED', 'CANCELLED'] }, AND:[visibleMemoirActivities(new Date()),visibleSuggestionActivities()] },
      select: activityMetadataSelect,
    })
    if (!activity) return buildActivityMetadata({ activityId, isPublic: false })

    const imageUrl = firstAbsoluteMetadataImageUrl([
      metadataImageVariantUrl(activity.bannerUrl),
      metadataImageVariantUrl(activity.coverUrl),
    ])
    return buildActivityMetadata({
      activityId,
      title: activity.title,
      description: activity.description,
      startsAt: activity.startsAt,
      endsAt: activity.endsAt,
      locationName: activity.locationName,
      locationAddress: activity.locationAddress,
      imageUrl,
    })
  } catch {
    // Do not expose database-backed activity fields when the public lookup is
    // unavailable or the activity is not in a public lifecycle state.
    return buildActivityMetadata({ activityId, isPublic: false })
  }
}

export default async function ActivityDetailPage({ params }: Readonly<{ params: Promise<{ activityId: string }> }>) {
  const { activityId } = await params
  const [publishedActivity, viewer] = await Promise.all([
    prisma.activity.findFirst({
      where: { id: activityId, status: 'PUBLISHED' },
      select: { ...activitySelect, topicProgram: true,TopicSuggestionProgram:{select:{activityId:true}} },
    }),
    getCurrentUser(),
  ])
  const activity = publishedActivity || await prisma.activity.findFirst({
    where: { id: activityId, status: 'CANCELLED' },
    select: { ...activitySelect, topicProgram: true,TopicSuggestionProgram:{select:{activityId:true}} },
  })
  if (!activity) notFound()
  if(activity.TopicSuggestionProgram){
    if(!topicSuggestionEnabled()||!publishedActivity)notFound()
    return <main className="site-page-main flat-page mx-auto w-full max-w-4xl space-y-5 px-4 py-6 sm:px-5 sm:py-8">
      <SuggestionTopicPublic key={viewer?.id??'guest'} activityId={activityId} viewerId={viewer?.id??null} title={activity.title} description={activity.description}/>
    </main>
  }
  const memoir = await readMemoirEntry(activityId, viewer?.id)
  if (memoir && !memoir.state.visible) notFound()
  if (memoir) return <main className="site-page-main min-w-0 space-y-6 py-5 sm:py-8" style={{ maxWidth: '64rem' }} data-memoir-detail>
    <AnnualMemoirEntry entry={memoir} description={activity.description} />
    <TopicActivityV2Panel activityId={activityId} isAuthenticated={Boolean(viewer)} currentUserId={viewer?.id}
      annualMemoir={{ canShare: memoir.state.canSubmitShare, hasSnapshot: memoir.hasSnapshot, ended: memoir.ended }} />
    <div className="text-right text-xs text-[var(--foreground-muted)]"><ActivityViewCounter activityId={activityId} initialCount={activity.viewCount} track={Boolean(viewer)} /></div>
  </main>
  const view = serializeActivityRow(activity)
  const topicV2Enabled = view.type === 'TOPIC_ACTIVITY' && Boolean(readTopicActivityV2Program(activity.topicProgram)?.enabled)
  let shareAuthor = { name: view.organizer || '私家E院', avatarUrl: null as string | null }
  if (activity.createdById) {
    try {
      const creator = await prisma.user.findUnique({ where: { id: activity.createdById }, select: activityCreatorSelect })
      if (creator && creator.status === 'ACTIVE' && !creator.isDeleted) {
        shareAuthor = {
          name: getPublicUserDisplayName(creator),
          avatarUrl: publicImageVariantUrl(profileImageUrl(creator.Profile?.avatarUrl || creator.avatarUrl), 'avatar-md'),
        }
      }
    } catch {
      // A missing creator profile must not prevent the public activity page or poster from rendering.
    }
  }
  const [registration, questions, topicStatusGroups, formSubmissionCount, topicParticipationRecord] = await Promise.all([
    viewer
      ? await prisma.activityRegistration.findFirst({ where: { activityId: view.id, userId: viewer.id }, orderBy: { registrationAttempt: 'desc' }, select: activityRegistrationSelect })
      : Promise.resolve(null),
    getActivityRegistrationQuestions(prisma, view.id),
    viewer && view.type === 'TOPIC_ACTIVITY'
      ? prisma.topicActivitySubmission.groupBy({ by: ['status'], where: { activityId: view.id, userId: viewer.id, commentDeletedAt: null, Comment: { is: { parentId: null, isDeleted: false } } }, _count: { _all: true } })
      : Promise.resolve([]),
    viewer && view.type === 'TOPIC_ACTIVITY'
      ? prisma.topicActivityFormSubmission.count({ where: { activityId: view.id, userId: viewer.id } })
      : Promise.resolve(0),
    viewer && view.type === 'TOPIC_ACTIVITY'
      ? prisma.topicActivityParticipation.findUnique({ where: { activityId_userId: { activityId: view.id, userId: viewer.id } }, select: { approvedSubmissionCount: true, rewardStatus: true, rewardEligibleAt: true, rewardGrantedAt: true } })
      : Promise.resolve(null),
  ])
  const topicCounts = { total: 0, pending: 0, approved: 0, rejected: 0 }
  for (const row of topicStatusGroups) {
    topicCounts.total += row._count._all
    if (row.status === 'PENDING') topicCounts.pending += row._count._all
    if (row.status === 'APPROVED') topicCounts.approved += row._count._all
    if (row.status === 'REJECTED') topicCounts.rejected += row._count._all
  }
  const topicStatus = view.type === 'TOPIC_ACTIVITY' && viewer ? {
    status: resolveTopicSubmissionStatus(topicCounts),
    submissionCount: topicCounts.total,
    formSubmissionCount,
    approvedSubmissionCount: topicCounts.approved,
    pendingSubmissionCount: topicCounts.pending,
    rejectedSubmissionCount: topicCounts.rejected,
    countedInActivity: topicCounts.approved > 0 && view.status !== 'CANCELLED',
    rewardStatus: topicCounts.approved > 0 || topicParticipationRecord?.rewardGrantedAt ? topicParticipationRecord?.rewardStatus || 'NOT_ELIGIBLE' : view.status === 'CANCELLED' ? 'CANCELLED' : 'NOT_ELIGIBLE',
    rewardEligibleAt: topicParticipationRecord?.rewardEligibleAt?.toISOString() || null,
    rewardGrantedAt: topicParticipationRecord?.rewardGrantedAt?.toISOString() || null,
  } : null
  const [lotteries, benefits] = await Promise.all([
    getPublicActivityLotteries(view.id, viewer?.id),
    readActivityBenefits(activity, viewer?.id, registration, topicStatus?.status),
  ])
  const availability = getActivityRegistrationState(view, view.signupCount)
  const activityMaterialAvailable = !view.linkedMaterial || (view.linkedMaterial.status === 'PUBLISHED' && view.linkedMaterial.stockRemaining > 0)

  return (
    <main className="site-page-main flat-page mx-auto w-full max-w-[1440px] space-y-5 px-4 py-6 sm:px-5 sm:py-8" style={{ maxWidth: '1440px' }}>
      <ActivityDetailView activity={view} shareAuthor={shareAuthor} isAuthenticated={Boolean(viewer)} currentUserId={viewer?.id} topicV2Enabled={topicV2Enabled} initialRegistration={registration ? serializeActivityRegistration(registration) : null} initialQuestions={questions} initialRegistrationState={availability.state} initialCanRegister={availability.canRegister && activityMaterialAvailable && Boolean(viewer) && registration?.status !== 'ACTIVE' && (registration?.status !== 'CANCELLED' || view.allowReregistration === true && !registration.verifiedAt && (!registration.LinkedMaterialRedemption || ['CANCELLED', 'REFUNDED'].includes(registration.LinkedMaterialRedemption.status)) && !lotteries.some(lottery=>lottery.status === 'DRAWN'))} initialTopicParticipation={topicStatus} lotteries={lotteries} benefits={benefits} />
      <p className="text-right text-xs font-bold text-[var(--foreground-muted)]"><ActivityViewCounter activityId={view.id} initialCount={view.viewCount} track={Boolean(viewer)} /></p>
    </main>
  )
}
