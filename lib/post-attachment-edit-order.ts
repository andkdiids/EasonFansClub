import {createHash} from 'node:crypto'

type Row = {id: string; sortOrder: number; url: string}
type Slot = {kind: 'E'; id: string} | {kind: 'I' | 'V'; index: number}

type RevisionPost = {title:string; content:string; richContent:unknown; boardId:string; visibility:string}
export function postAttachmentRevision(postId: string, rows: readonly Row[], post: RevisionPost) {
  const data = [...rows].sort((a,b) => a.sortOrder-b.sortOrder || a.id.localeCompare(b.id))
  return createHash('sha256').update(JSON.stringify([postId,post.title,post.content,post.richContent,post.boardId,post.visibility,data.map(r=>[r.id,r.sortOrder,r.url])])).digest('hex')
}

type EditOrder = {version: 1; revision: string; kinds: string; existingIds: string[]}

export function parsePostAttachmentEdit(raw: unknown): EditOrder | undefined {
  if (raw === undefined) return undefined
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('INVALID_POST_ATTACHMENT_ORDER')
  const {version, revision, kinds, existingIds} = raw as Record<string, unknown>
  if (version !== 1 || typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision) ||
      typeof kinds !== 'string' || kinds.length > 12 || /[^EIV]/.test(kinds) ||
      !Array.isArray(existingIds) || existingIds.length > 12 ||
      !existingIds.every(id => typeof id === 'string' && id.length > 0 && id.length <= 64) ||
      new Set(existingIds).size !== existingIds.length) throw new Error('INVALID_POST_ATTACHMENT_ORDER')
  return {version,revision,kinds,existingIds}
}

export function planPostAttachmentEdit(order: EditOrder, retainedIds: readonly string[], images: number, videos: number) {
  const expected = new Set(retainedIds)
  let e=0, i=0, v=0
  if (order.kinds.length !== retainedIds.length+images+videos || order.existingIds.length !== expected.size ||
      !order.existingIds.every(id => expected.has(id))) throw new Error('INVALID_POST_ATTACHMENT_ORDER')
  const slots: Slot[] = [...order.kinds].map(kind => {
    if (kind === 'E' && e < order.existingIds.length) return {kind,id:order.existingIds[e++]}
    if (kind === 'I' && i < images) return {kind,index:i++}
    if (kind === 'V' && v < videos) return {kind,index:v++}
    throw new Error('INVALID_POST_ATTACHMENT_ORDER')
  })
  return slots
}

/** Legacy image reorder should not move existing videos out of their visible gaps. */
export function legacyRetainedAttachmentOrder(rows: readonly Row[], imageIds: readonly string[], videoIds: readonly string[]) {
  const videoSet = new Set(videoIds), keepSet = new Set([...imageIds, ...videoIds])
  let index=0
  return rows.filter(row => keepSet.has(row.id)).map(row => videoSet.has(row.id) ? row.id : imageIds[index++])
}
