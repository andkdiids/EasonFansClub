import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { serializeFeedback } from '../lib/feedback'

const owner = { id: 'owner', uid: 12345, nickname: 'Owner', avatarUrl: null, Profile: null }
const now = new Date('2026-12-10T00:00:00.000Z')
const root = { id: 'feedback-id', userId: owner.id, User: owner, title: 'Example', content: 'repeated text',
  type: 'BUG', status: 'OPEN', createdAt: now, FeedbackReply: [], FeedbackAttachment: [] }
const attachment = (id: string) => ({ id, url: 'https://media.ecfc.fans/media/feedback/' + id + '.webp', mimeType: 'image/webp', createdAt: now })
const reply = (id: string, content: string, offset: number, pics: string[]) => ({
  id, authorRole: 'USER', content, adminId: owner.id, User: owner, createdAt: new Date(now.getTime() + offset),
  isReadByUser: true, isReadByAdmin: false, FeedbackAttachment: pics.map(attachment),
})
function serialize(input: unknown) {
  return serializeFeedback(input as Parameters<typeof serializeFeedback>[0], { includeContact: true, forAdmin: true })
}

test('the stored opening and an immediate same-text follow-up are retained with separate attachments', () => {
  const result = serialize({ ...root, FeedbackReply: [
    reply('opening', root.content, 0, ['pic-1', 'pic-2']), reply('duplicate-body', root.content, 300, ['follow-up-pic']),
  ] })
  assert.deepEqual(result.replies.map(x => [x.id, ...x.attachments.map(a => a.id)]), [
    ['opening', 'pic-1', 'pic-2'], ['duplicate-body', 'follow-up-pic'],
  ])
})

test('image-only historical root creates a visible canonical opening without suppressing later attachments', () => {
  const result = serialize({ ...root, content: '', FeedbackAttachment: [attachment('root-pic')], FeedbackReply: [
    reply('first-follow-up', 'more details', 800, ['more-pic']),
    reply('later-empty-content', '', 900, ['later-pic']),
  ] })
  assert.deepEqual(result.replies.map(x => [x.id, ...x.attachments.map(a => a.id)]), [
    ['initial-feedback-id', 'root-pic'], ['first-follow-up', 'more-pic'], ['later-empty-content', 'later-pic'],
  ])
})

test('the moderator panel uses canonical opening attachments; the creation guard consumes current uploaded state', () => {
  const admin = readFileSync('app/admin/feedback/AdminFeedbackPanel.tsx', 'utf8')
  const create = readFileSync('app/feedback/FeedbackCenter.tsx', 'utf8')
  const upload = readFileSync('components/FeedbackImageUploader.tsx', 'utf8')
  assert.match(admin, /const opening = detail\?\.replies\?\.\[0\]/)
  assert.match(admin, /openingContent \|\| openingAttachments\?\.length/)
  assert.match(admin, /<AttachmentGrid attachments=\{openingAttachments\}/)
  assert.doesNotMatch(admin, /item\.content === detail\.content/)
  assert.match(create, /if \(createSubmitBusyRef\.current \|\| createUploadBusyRef\.current\) return/)
  assert.match(create, /body: JSON\.stringify\(\{ \.\.\.form, attachments: selectedAttachments \}\)/)
  assert.match(upload, /applyItems\(\[\.\.\.itemsRef\.current, \.\.\.accepted\]\)/)
})
