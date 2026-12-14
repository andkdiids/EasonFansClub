import {Prisma} from '@prisma/client'
import {prisma} from '@/lib/prisma'
import {collectPostTopicNames, PostTopicInputError} from '@/lib/post-topics'
import type {RichTextContent} from '@/lib/rich-text'

type HeldEdit = {
  postId: string; ownerId: string; revision: Date; title: string; content: string;
  summary: string; richContent: RichTextContent | null;
}

/** Only mutate text while the worker still owns the publication lifecycle. */
export function saveHeldVideoPostText(input: HeldEdit) {
  return prisma.$transaction(async tx => {
    // Match the worker's intent → post lock order. READY cannot regress to held.
    const rows = await tx.$queryRaw<{state: string; topicNames: unknown}[]>`
      SELECT \`state\`, \`topicNames\` FROM \`WebPostVideoSubmission\` WHERE \`postId\` = ${input.postId} FOR UPDATE
    `
    const intent = rows[0]
    if (!intent || !['PROCESSING', 'FAILED'].includes(intent.state)) return 'stale'
    const where = {id: input.postId, authorId: input.ownerId, isDeleted: false, publishedAt: null,
      status: 'DRAFT' as const, publicationStatus: 'WAITING_REVIEW' as const, moderationStatus: 'APPROVED' as const,
      updatedAt: input.revision}
    if (!await tx.post.findFirst({where, select: {id: true}})) return 'stale'
    let topics: string[]
    try {
      topics = collectPostTopicNames({content: input.content, richContent: input.richContent, topicNames: intent.topicNames})
    } catch (error) {
      if (error instanceof PostTopicInputError) return 'topics'
      throw error
    }
    const updated = await tx.post.updateMany({where, data: {
      title: input.title, content: input.content, summary: input.summary,
      richContent: input.richContent ? input.richContent as Prisma.InputJsonValue : Prisma.DbNull,
    }})
    if (updated.count !== 1) return 'stale'
    await tx.webPostVideoSubmission.update({where: {postId: input.postId}, data: {topicNames: topics}})
    return 'saved'
  })
}
