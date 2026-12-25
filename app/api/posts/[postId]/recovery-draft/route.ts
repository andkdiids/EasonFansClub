import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { saveRejectedPostRecoveryDraft } from '@/lib/rejected-post-recovery-draft'
import { parseRejectedPostRecoveryScope } from '@/lib/rejected-post-retention'
import { hasValidRequestOrigin } from '@/lib/security'

const reply = (code: number, status: string, version?: number) => NextResponse.json(
  { status, ...(version === undefined ? {} : { version }) },
  { status: code, headers: { 'Cache-Control': 'private, no-store' } },
)

async function readBody(request: Request) {
  const reader = request.body?.getReader()
  if (!reader) return { error: 400 } as const
  const chunks: Uint8Array[] = []
  let bytes = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > 384 * 1024) {
        await reader.cancel().catch(() => undefined)
        return { error: 413 } as const
      }
      chunks.push(value)
    }
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 400 } as const
    return { body: value as Record<string, unknown> } as const
  } catch {
    return { error: 400 } as const
  } finally {
    reader.releaseLock()
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ postId: string }> }) {
  if (process.env.POST_REJECTION_RETENTION_ENABLED !== 'true') return reply(404, 'unavailable')
  if (!hasValidRequestOrigin(request)) return reply(403, 'unavailable')
  const user = await getCurrentUser()
  if (!user) return reply(401, 'unavailable')
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) return reply(415, 'invalid')
  const input = await readBody(request)
  if (!input.body) return reply(input.error, 'invalid')
  const scope = parseRejectedPostRecoveryScope(input.body.scope)
  if (!scope) return reply(400, 'invalid')
  const { postId } = await params
  try {
    const result = await saveRejectedPostRecoveryDraft(prisma, {
      postId, authorId: user.id,
      expectedPostUpdatedAt: new Date(scope.postUpdatedAt),
      expectedRejectedAt: new Date(scope.rejectedAt),
      expectedNoticeCommittedAt: new Date(scope.noticeCommittedAt),
      expectedVersion: scope.version, snapshot: input.body.snapshot,
    })
    if (result.status === 'saved') return reply(200, 'saved', result.draft.version)
    const codes = { unchanged: 200, expired: 410, invalid: 422, conflict: 409, disabled: 404, unavailable: 404 }
    return reply(codes[result.status], result.status)
  } catch (error) {
    console.warn('[rejected-post-recovery:save]', { postId, error: error instanceof Error ? error.name : 'UnknownError' })
    return reply(503, 'unavailable')
  }
}