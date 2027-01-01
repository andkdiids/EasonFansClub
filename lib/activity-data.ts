import { publicImageUrl } from '@/lib/images'
import { serializeActivity } from '@/lib/activity'
import type { Prisma } from '@prisma/client'

export const activitySelect = {
  id: true,
  title: true,
  subtitle: true,
  description: true,
  type: true,
  status: true,
  coverUrl: true,
  bannerUrl: true,
  locationName: true,
  locationAddress: true,
  onlineUrl: true,
  pointsReward: true,
  registrationFee: true,
  allowReregistration: true,
  feeDescription: true,
  signupLimit: true,
  signupCount: true,
  startsAt: true,
  endsAt: true,
  registrationStartAt: true,
  registrationEndAt: true,
  verificationMode: true,
  organizer: true,
  contactInfo: true,
  isFeatured: true,
  isPinned: true,
  pinToPlaza: true,
  activityPostId: true,
  participationRule: true,
  participationMode: true,
  allowImageAttachments: true,
  formSchema: true,
  rewardGrantMode: true,
  rewardGrantAt: true,
  rewardPoints: true,
  rewardBadgeIds: true,
  sortOrder: true,
  viewCount: true,
  publishedAt: true,
  createdById: true,
  updatedById: true,
  createdAt: true,
  updatedAt: true,
  linkedMaterial: {
    select: {
      id: true,
      title: true,
      description: true,
      coverImageUrl: true,
      status: true,
      stockTotal: true,
      stockRemaining: true,
      exchangeStartAt: true,
      exchangeEndAt: true,
      redeemEndAt: true,
    },
  },
  _count: { select: { ActivityRegistration: { where: { status: { in: ['ACTIVE'] } } } } },
  Topics: { select: { id: true, name: true } },
} satisfies Prisma.ActivitySelect

export type ActivityRow = Prisma.ActivityGetPayload<{ select: typeof activitySelect }>

export function serializeActivityRow(row: ActivityRow, now = new Date(), includeRewardBadgeIds = false) {
  const { _count, ...activity } = row
  return serializeActivity({
    ...activity,
    topics: activity.Topics,
    coverUrl: publicImageUrl(activity.coverUrl),
    bannerUrl: publicImageUrl(activity.bannerUrl),
    linkedMaterial: activity.linkedMaterial
      ? { ...activity.linkedMaterial, coverImageUrl: publicImageUrl(activity.linkedMaterial.coverImageUrl) }
      : null,
    // Activity.signupCount is a legacy denormalized value. The relation count
    // is the source of truth for every public/admin activity read.
    signupCount: _count.ActivityRegistration,
  }, now, includeRewardBadgeIds)
}
