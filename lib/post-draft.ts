import { parseComposerMediaOrder, type ComposerMediaOrder } from '@/lib/composer-media-order'
import { parseRequestedWebPostVideoIds } from '@/lib/web-post-video-references'
import { parseContentImageUrls } from '@/lib/content-images'
import { storedImageUrl } from '@/lib/images'
import { validateRichPostContent, type RichTextContent } from '@/lib/rich-text'
import { normalizeTopicKey, normalizeTopicName } from '@/lib/post-topics'
import { parsePostExpiryType, type PostExpiryType } from '@/lib/post-lifecycle'
import { parseDateTimeLocalInZone } from '@/lib/post-scheduling'

export const POST_DRAFT_STORAGE_KEY = 'eason-forum-post-draft:v2'
export const POST_DRAFT_AUTOSAVE_DEBOUNCE_MS = 1000
export const POST_DRAFT_LOCAL_CACHE_DEBOUNCE_MS = 250
export const POST_DRAFT_MAX_TITLE_LENGTH = 120
export const POST_DRAFT_MAX_CONTENT_LENGTH = 20_000
export const POST_DRAFT_MAX_STICKER_NAME_LENGTH = 120
export const POST_DRAFT_MAX_STICKER_URL_LENGTH = 2_000

export type PostDraftSticker = {
  id: string
  name: string | null
  url: string
  type: 'STATIC' | 'GIF'
}


export type PostDraftPublishSettings = {
  visibility: 'PUBLIC' | 'PRIVATE'
  mode: 'IMMEDIATE' | 'SCHEDULED'
  scheduledLocal: string
}

export function parseDraftPublishSettings(value: unknown): PostDraftPublishSettings | undefined {
  if (!isRecord(value)) return undefined
  if (value.visibility !== 'PRIVATE' && value.visibility !== 'PUBLIC') return undefined
  if (value.mode !== 'IMMEDIATE' && value.mode !== 'SCHEDULED') return undefined
  if (typeof value.scheduledLocal !== 'string' || value.scheduledLocal.length > 16) return undefined
  if (value.scheduledLocal && !parseDateTimeLocalInZone(value.scheduledLocal)) return undefined
  return { visibility: value.visibility, mode: value.mode, scheduledLocal: value.scheduledLocal }
}

export type PostDraftPayload = {
  boardId: string
  title: string
  content: string
  richContent: RichTextContent | null
  imageUrls: string[]
  videoAssetIds?: string[]
  mediaOrder?: ComposerMediaOrder
  pendingSticker: PostDraftSticker | null
  topicNames: string[]
  expiryType: PostExpiryType | null
  publishSettings?: PostDraftPublishSettings
}

export type StoredPostDraft = PostDraftPayload & {
  localUpdatedAt: string
  serverVersion: number | null
  serverDraftId?: string
}

export type ServerPostDraft = PostDraftPayload & {
  id: string
  version: number
  updatedAt: string
}

export function postDraftStorageKey(userId: string) {
  return `${POST_DRAFT_STORAGE_KEY}:${userId}`
}

export function postDraftConflictStorageKey(userId: string) {
  return `${postDraftStorageKey(userId)}:conflict`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeSticker(value: unknown): PostDraftSticker | null {
  if (!isRecord(value)) return null
  const id = typeof value.id === 'string' ? value.id.trim().slice(0, 191) : ''
  const url = typeof value.url === 'string' ? storedImageUrl(value.url)?.slice(0, POST_DRAFT_MAX_STICKER_URL_LENGTH) || '' : ''
  const type = value.type === 'STATIC' || value.type === 'GIF' ? value.type : null
  if (!id || !url || !type) return null
  const name = typeof value.name === 'string'
    ? value.name.slice(0, POST_DRAFT_MAX_STICKER_NAME_LENGTH)
    : null
  return { id, name, url, type }
}

function normalizeTopicNames(value: unknown) {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const names: string[] = []
  for (const item of value) {
    const name = normalizeTopicName(item)
    if (!name) continue
    const key = normalizeTopicKey(name)
    if (seen.has(key)) continue
    seen.add(key)
    names.push(name)
    if (names.length >= 5) break
  }
  return names
}

/**
 * Normalize both legacy local records and server payloads into the exact
 * state shape used by the create editor. Rich JSON remains authoritative for
 * formatted content; plain text is retained for old local drafts.
 */
export function parsePostDraftPayload(
  value: unknown,
  validBoardIds?: readonly string[],
): PostDraftPayload | null {
  if (!isRecord(value)) return null

  const rawBoardId = typeof value.boardId === 'string' ? value.boardId.trim().slice(0, 80) : ''
  const boardId = validBoardIds && rawBoardId && !validBoardIds.includes(rawBoardId) ? '' : rawBoardId
  const title = typeof value.title === 'string' ? value.title.slice(0, POST_DRAFT_MAX_TITLE_LENGTH) : ''
  let content = typeof value.content === 'string' ? value.content.slice(0, POST_DRAFT_MAX_CONTENT_LENGTH) : ''
  let richContent: RichTextContent | null = null

  if (value.richContent !== null && value.richContent !== undefined) {
    const richResult = validateRichPostContent(value.richContent)
    if (richResult.valid) {
      richContent = richResult.value
      content = richResult.plainText
    }
  }

  const publishSettings = parseDraftPublishSettings(value.publishSettings)
  let videoAssetIds: string[] | undefined
  if (value.videoAssetIds !== undefined && value.videoAssetIds !== null) {
    try { videoAssetIds = parseRequestedWebPostVideoIds(value.videoAssetIds) } catch { /* Unusable local metadata. */ }
  }
  const rawImageUrls = value.imageUrls
  const imageUrls = Array.isArray(rawImageUrls)
    ? parseContentImageUrls(rawImageUrls)
    : []

  return {
    boardId,
    title,
    content,
    richContent,
    imageUrls,
    ...(videoAssetIds ? { videoAssetIds } : {}),
    ...(() => { try {
      const mediaOrder = parseComposerMediaOrder(value.mediaOrder ?? undefined, imageUrls.length, videoAssetIds?.length ?? 0)
      return mediaOrder ? {mediaOrder} : {}
    } catch { return {} } })(),
    pendingSticker: normalizeSticker(value.pendingSticker),
    topicNames: normalizeTopicNames(value.topicNames),
    expiryType: parsePostExpiryType(value.expiryType),
    ...(publishSettings ? { publishSettings } : {}),
  }
}

export function parseStoredPostDraft(
  raw: string | null,
  validBoardIds?: readonly string[],
): StoredPostDraft | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    const payload = parsePostDraftPayload(parsed, validBoardIds)
    if (!payload || !isRecord(parsed)) return null
    const localUpdatedAt = typeof parsed.localUpdatedAt === 'string' && !Number.isNaN(Date.parse(parsed.localUpdatedAt))
      ? parsed.localUpdatedAt
      : new Date(0).toISOString()
    const serverVersion = Number.isInteger(parsed.serverVersion) && Number(parsed.serverVersion) > 0
      ? Number(parsed.serverVersion)
      : null
    const serverDraftId = typeof parsed.serverDraftId === 'string' ? parsed.serverDraftId : undefined
    return { ...payload, localUpdatedAt, serverVersion, ...(serverDraftId ? { serverDraftId } : {}) }
  } catch {
    return null
  }
}

export function serializePostDraftPayload(payload: PostDraftPayload) {
  return {
    boardId: payload.boardId,
    title: payload.title,
    content: payload.content,
    richContent: payload.richContent,
    imageUrls: [...payload.imageUrls],
    ...(payload.videoAssetIds ? { videoAssetIds: [...payload.videoAssetIds] } : {}),
    ...(payload.mediaOrder ? { mediaOrder: {...payload.mediaOrder} } : {}),
    pendingSticker: payload.pendingSticker,
    topicNames: [...payload.topicNames],
    expiryType: payload.expiryType,
    ...(payload.publishSettings ? { publishSettings: { ...payload.publishSettings } } : {}),
  }
}

export function createStoredPostDraft(
  payload: PostDraftPayload,
  serverVersion: number | null,
  localUpdatedAt = new Date().toISOString(),
  serverDraftId?: string,
): StoredPostDraft {
  return {
    ...serializePostDraftPayload(payload),
    localUpdatedAt,
    serverVersion,
    ...(serverDraftId ? { serverDraftId } : {}),
  }
}

export function postDraftLocalCopyPrefix(userId: string) {
  return postDraftStorageKey(userId) + ':copy:'
}

export function validPostDraftLocalCopyId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9-]{16,64}$/i.test(value)
}

export function isLocalContinuation(local: StoredPostDraft | null, server: Pick<ServerPostDraft, 'id' | 'version'>) {
  return local?.serverDraftId === server.id && local?.serverVersion === server.version
}

export function postDraftPayloadKey(payload: PostDraftPayload) {
  return JSON.stringify(serializePostDraftPayload(payload))
}

type DraftRichNode = { type: string; text?: string; content?: readonly DraftRichNode[] }

function hasDraftRichContent(node: DraftRichNode): boolean {
  if (node.type === 'text') return Boolean(node.text?.trim())
  if (['image', 'musicReference', 'postReference', 'activityReference', 'materialReference', 'userMention'].includes(node.type)) return true
  return node.content?.some(hasDraftRichContent) ?? false
}

export function hasMeaningfulPostDraftContent(payload: PostDraftPayload) {
  return Boolean(
    payload.title.trim()
    || payload.content.trim()
    || payload.imageUrls.length
    || payload.videoAssetIds?.length
    || payload.pendingSticker
    || payload.richContent?.content.some(hasDraftRichContent),
  )
}

export const POST_DRAFT_FIELDS: readonly (keyof PostDraftPayload)[] = [
  'boardId', 'title', 'content', 'richContent', 'imageUrls', 'videoAssetIds', 'mediaOrder',
  'pendingSticker', 'topicNames', 'expiryType', 'publishSettings',
]

function postDraftFieldKey(value: unknown) {
  return JSON.stringify(value ?? null)
}

/**
 * Precedence for an ASYNCHRONOUS draft restore.
 *
 * `restoreDraft()` awaits GET /api/posts/draft while the form is already
 * rendered. Any choice the user makes before that request resolves (notably the
 * 限时发布 / expiryType selection, which decides whether a scheduled post is a
 * 限时今日帖子) belongs to the current editing session and must win over the
 * older server draft. Fields the user has not touched may still be restored.
 *
 * Persisted visibility and schedule are restored unless changed in this session.
 *
 * `expiryType` is ALWAYS session-owned. It is a per-post, per-publication
 * decision (the limit starts counting when the post becomes public), so a
 * stale saved draft - server-side or browser-local - must never silently turn
 * an ordinary scheduled post into a 限时今日帖子. Only an explicit
 * conflict-resolution action may apply the persisted choice.
 */
export function mergeRestoredPostDraft(
  restored: PostDraftPayload,
  current: PostDraftPayload,
  baseline: PostDraftPayload,
): PostDraftPayload {
  const r = serializePostDraftPayload(restored)
  const c = serializePostDraftPayload(current)
  const b = serializePostDraftPayload(baseline)
  const resolveField = <K extends keyof PostDraftPayload>(field: K): PostDraftPayload[K] =>
    postDraftFieldKey(c[field]) === postDraftFieldKey(b[field]) ? r[field] : c[field]
  return {
    boardId: resolveField('boardId'),
    title: resolveField('title'),
    content: resolveField('content'),
    richContent: resolveField('richContent'),
    ...((c.mediaOrder || r.mediaOrder || b.mediaOrder) ? (() => {
      const keys = ['imageUrls', 'videoAssetIds', 'mediaOrder'] as const
      const chosen = keys.every(field => postDraftFieldKey(c[field]) === postDraftFieldKey(b[field])) ? r : c
      return {imageUrls: chosen.imageUrls, videoAssetIds: chosen.videoAssetIds, mediaOrder: chosen.mediaOrder}
    })() : {imageUrls: resolveField('imageUrls'), videoAssetIds: resolveField('videoAssetIds')}),
    pendingSticker: resolveField('pendingSticker'),
    topicNames: resolveField('topicNames'),
    publishSettings: resolveField('publishSettings'),
    // Never resurrect a limited-time choice from a saved draft. The value in
    // `current` is whatever the user chose in this session (null by default).
    expiryType: c.expiryType,
  }
}

export function normalizeServerPostDraft(
  value: unknown,
  validBoardIds?: readonly string[],
): ServerPostDraft | null {
  if (!isRecord(value)) return null
  const payload = parsePostDraftPayload(value, validBoardIds)
  const id = typeof value.id === 'string' ? value.id : ''
  const version = Number.isInteger(value.version) ? Number(value.version) : 0
  const updatedAt = typeof value.updatedAt === 'string' ? value.updatedAt : ''
  if (!payload || !id || version < 1 || Number.isNaN(Date.parse(updatedAt))) return null
  return { ...payload, id, version, updatedAt }
}
