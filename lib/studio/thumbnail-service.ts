import {
  isStudioThumbnailDigest, isStudioThumbnailId, MAX_THUMBNAIL_BYTES, parseThumbnailMarker,
  readStudioThumbnailSource, renderStudioThumbnail, sha256, sourceDigest, thumbnailMarker, thumbnailObjectKey,
} from './thumbnail-core'

export type ThumbnailRow = {
  id: string; userId: string; toolSlug: string; thumbnailUrl: string | null; updatedAt: Date;
  visibility: 'PRIVATE' | 'PUBLIC' | 'UNLISTED'; reviewStatus: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
  userActive: boolean;
}

export type ThumbnailSnapshot = ThumbnailRow & { data: unknown }

type MediaRead = {
  readRow: (id: string) => Promise<ThumbnailRow | null>;
  canModerate: () => Promise<boolean>;
  readPrivateBytes: (key: string) => Promise<Buffer>;
}
type MediaWrite = {
  putPrivateBytes: (key: string, bytes: Buffer) => Promise<void>;
  checkScopedHead: (key: string) => Promise<boolean>;
  currentSourceCas: (expected: ThumbnailRow, sourceDigest: string, marker: string) => Promise<boolean>;
}

function publicEligible(row: ThumbnailRow) {
  return row.userActive && row.visibility === 'PUBLIC' && row.reviewStatus === 'APPROVED'
}
function rowFor(row: ThumbnailRow | null, projectId: string, digest: string): row is ThumbnailRow {
  return Boolean(row && row.id === projectId && row.toolSlug === 'beads' && parseThumbnailMarker(row.thumbnailUrl) === digest)
}

export async function readGuardedStudioThumbnail(
  ctx: { viewerId: string; projectId: string; digest: string | null },
  deps: MediaRead,
): Promise<{ status: 200; bytes: Buffer } | { status: 404 | 503 }> {
  if (!isStudioThumbnailId(ctx.projectId) || !isStudioThumbnailDigest(ctx.digest)) return { status: 404 }
  try {
    const first = await deps.readRow(ctx.projectId)
    if (!rowFor(first, ctx.projectId, ctx.digest)) return { status: 404 }
    const allowed = async (row: ThumbnailRow) => (row.userActive && row.userId === ctx.viewerId) || publicEligible(row) || await deps.canModerate()
    if (!await allowed(first)) return { status: 404 }
    const key = thumbnailObjectKey(first.userId, first.id, ctx.digest)
    if (!key) return { status: 404 }
    const bytes = await deps.readPrivateBytes(key)
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_THUMBNAIL_BYTES || sha256(bytes) !== ctx.digest) return { status: 503 }
    // No long-lived grant: a revocation or new cover while COS was streaming loses.
    const last = await deps.readRow(ctx.projectId)
    if (!rowFor(last, ctx.projectId, ctx.digest) || last.userId !== first.userId || !await allowed(last)) return { status: 404 }
    return { status: 200, bytes }
  } catch {
    return { status: 503 }
  }
}

export async function writePrivateStudioThumbnail(expected: ThumbnailSnapshot, deps: MediaWrite) {
  if (expected.toolSlug !== 'beads') return { saved: false, reason: 'different-tool' } as const
  const source = readStudioThumbnailSource(expected.data)
  if (!source.ok) return { saved: false, reason: source.reason } as const
  try {
    const { bytes, digest } = await renderStudioThumbnail(source)
    const marker = thumbnailMarker(digest)
    const key = thumbnailObjectKey(expected.userId, expected.id, digest)
    if (!key) return { saved: false, reason: 'invalid-object-key' } as const
    if (expected.thumbnailUrl === marker && await deps.checkScopedHead(key)) {
      return await deps.currentSourceCas(expected, sourceDigest(source), marker)
        ? { saved: true, reason: 'unchanged', marker } as const
        : { saved: false, reason: 'source-changed' } as const
    }
    await deps.putPrivateBytes(key, bytes)
    return await deps.currentSourceCas(expected, sourceDigest(source), marker)
      ? { saved: true, reason: 'stored', marker } as const
      : { saved: false, reason: 'source-changed' } as const
  } catch {
    return { saved: false, reason: 'retry-storage' } as const
  }
}
