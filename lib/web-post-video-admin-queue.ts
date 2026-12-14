import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'

export const videoReviewTabs = ['active', 'failed', 'pending', 'reviewed'] as const
export type VideoReviewTab = typeof videoReviewTabs[number]

export function parseVideoReviewTab(input?: string): VideoReviewTab {
  return videoReviewTabs.includes(input as VideoReviewTab) ? input as VideoReviewTab : 'active'
}

export function videoQueueStage(state: string, assets: readonly {state: string; leaseUntil: Date | null}[], now: Date) {
  if (state === 'FAILED') return '视频处理失败'
  if (state === 'READY') return '视频已就绪'
  if (assets.some(asset => asset.state === 'PROCESSING' && asset.leaseUntil && asset.leaseUntil > now)) return '视频处理中'
  if (assets.length && assets.every(asset => asset.state === 'READY')) return '等待提交审核'
  return '等待视频处理'
}

const PAGE_SIZE = 25
export async function listAdminVideoReviewJobs(tab: VideoReviewTab, before: string | undefined, now = new Date()) {
  const postWhere: Prisma.PostWhereInput = {
    isDeleted: false,
    ...(tab === 'pending' ? { moderationStatus: 'PENDING' } : {}),
    ...(tab === 'reviewed' ? { moderationStatus: { in: ['APPROVED', 'REJECTED', 'VIOLATION'] }, reviewedAt: { not: null } } : {}),
  }
  const state = tab === 'active' ? 'PROCESSING' : tab === 'failed' ? 'FAILED' : 'READY'
  const cursor = before && /^[A-Za-z0-9_-]{1,80}$/.test(before) ? before : null
  const rows = await prisma.webPostVideoSubmission.findMany({
    where: {state, Post: { is: postWhere }},
    orderBy: [{createdAt:'desc'}, {postId:'desc'}],
    ...(cursor ? {cursor:{postId:cursor}, skip:1} : {}),
    take: PAGE_SIZE + 1,
    select: {postId:true, state:true, createdAt:true, Post:{select:{authorId:true, title:true, moderationStatus:true,
      User:{select:{uid:true, nickname:true, Profile:{select:{displayName:true}}}}}}},
  })
  const visible = rows.slice(0,PAGE_SIZE)
  const assets = tab === 'active' && visible.length ? await prisma.webPostVideoAsset.findMany({
    where: { consumedByPostId: { in: visible.map(row=>row.postId) } },
    select: { consumedByPostId:true, ownerId:true, state:true, leaseUntil:true },
  }) : []
  return {
    items: visible.map(({Post, ...row})=>({
      ...row,
      title: Post.title, status: Post.moderationStatus,
      author: Post.User.Profile?.displayName || Post.User.nickname, uid: Post.User.uid,
      stage: videoQueueStage(row.state, assets.filter(asset=>asset.consumedByPostId===row.postId && asset.ownerId===Post.authorId),now),
    })),
    next: rows.length > PAGE_SIZE ? visible.at(-1)?.postId : undefined,
  }
}
