import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { readTopicLotteryMigrationPhases } from '../scripts/topic-lottery-migration-plan'

const root = process.cwd()
const read = (file: string) => readFileSync(join(root, file), 'utf8')

test('活动编辑器字段标题、类型和各控件使用可见语义标签', () => {
  const editor = read('components/activities/TopicActivityFormDesigner.tsx')
  const css = read('app/globals.css')
  for (const label of ['字段标题', '字段类型', '单行文字', '多行文字', '单选', '多选', '图片']) assert.ok(editor.includes(label), `缺少编辑器文案：${label}`)
  assert.match(editor, /topic-activity-form-builder/)
  assert.match(css, /\.topic-activity-form-builder[\s\S]*--foreground/)
  assert.match(css, /:focus-visible[\s\S]*var\(--primary\)/)
  assert.match(css, /::placeholder[\s\S]*var\(--foreground-muted\)/)
  assert.doesNotMatch(editor, /dark:bg-black|dark:bg-slate-950/)
})

test('同一个全宽表单组件用于活动详情和活动主帖，字段按窄屏纵向排布', () => {
  const participation = read('components/activities/TopicActivityFormParticipation.tsx')
  const activityDetail = read('components/activities/ActivityDetailView.tsx')
  const postDetail = read('app/posts/[postId]/page.tsx')
  assert.match(participation, /id=\{`topic-activity-form-\$\{activityId\}`\}/)
  assert.match(participation, /w-full min-w-0/)
  assert.match(participation, /grid gap-2/)
  assert.match(activityDetail, /<TopicActivityFormParticipation activityId=\{activity\.id\}/)
  assert.match(activityDetail, /data-activity-extra[^\n]*<TopicActivityFormParticipation/)
  assert.match(read('app/globals.css'), /\.activity-detail-layout > \[data-activity-extra\] \{ grid-column: 1 \/ -1; \}/)
  assert.match(postDetail, /<TopicActivityFormParticipation activityId=\{topicActivity\.id\}/)
  assert.match(postDetail, /topicActivityMode === 'FORM' \|\| topicActivityMode === 'BOTH'/)
  assert.doesNotMatch(postDetail, /href=\{`#topic-activity-form-/)
})

test('活动主帖优先展示规范化活动封面，再回退首张帖子图片，普通帖子不渲染占位', () => {
  const post = read('app/posts/[postId]/page.tsx')
  assert.match(post, /coverUrl: true/)
  assert.match(post, /publicImageUrl\(topicActivity\.coverUrl\)[\s\S]*publicImageUrl\(post\.PostMedia\[0\]/)
  assert.match(post, /topicActivity \? <section aria-label="话题活动信息"/)
  assert.match(post, /topicActivityCoverUrl \? <img/)
  assert.match(post, /topicActivity\.participationRule/)
  assert.match(post, /topicActivityMode === 'BOTH'/)
})

test('帖子管理员表单入口显示数量并复用 Activity Admin 的同一管理器', () => {
  const post = read('app/posts/[postId]/page.tsx')
  const manager = read('app/admin/activities/TopicActivityFormSubmissionManager.tsx')
  const admin = read('app/admin/activities/ActivityAdminManager.tsx')
  assert.match(post, /TopicActivityFormSubmissionEntry activityId=\{topicActivity\.id\} count=\{topicActivity\.formSubmissionCount \?\? topicActivity\._count\.TopicActivityFormSubmission\}/)
  assert.match(manager, /表单提交（\{[a-zA-Z]+\}）/)
  assert.match(manager, /<TopicActivityFormSubmissionManager activityId=\{activityId\}/)
  assert.match(admin, /TopicActivityFormSubmissionManager activityId=\{formSubmissionActivityId\}/)
  assert.match(admin, /表单提交管理/)
  assert.match(manager, /answersSnapshot\.map/)
  assert.match(manager, /TopicActivityImagePicker[\s\S]*ADMIN_REPLY/)
})

test('V5表单只查看回复，筛选按回复状态，评论审核确认保留', () => {
  const manager = read('app/admin/activities/TopicActivityFormSubmissionManager.tsx')
  const route = read('app/api/admin/activities/[activityId]/form-submissions/route.ts')
  assert.doesNotMatch(manager, /确认通过这份参与表单|确认拒绝这份参与表单|pendingReview/)
  assert.match(manager, /REPLIED/)
  assert.match(manager, /UNREPLIED/)
  assert.doesNotMatch(manager, /window\.prompt/)
  assert.match(route, /repliedForms/)
  assert.match(route, /unrepliedForms/)
  assert.match(read('components/activities/ReviewConfirmDialog.tsx'), /确认通过这条参与内容/)
  assert.match(read('components/PostRepliesSection.tsx'), /ReviewConfirmDialog/)
})

test('Topic Activity 自动审核/回复通知使用系统身份，普通社交通知不变', () => {
  const commentReview = read('app/api/admin/topic-activity-submissions/[submissionId]/route.ts')
  const formReview = read('app/api/admin/topic-activity-form-submissions/[submissionId]/review/route.ts')
  const formReply = read('app/api/admin/topic-activity-form-submissions/[submissionId]/replies/route.ts')
  const notificationUi = read('app/notifications/NotificationsClient.tsx')
  assert.match(commentReview, /actorId: null/)
  assert.match(formReview, /FORM_REVIEW_DISABLED/)
  assert.doesNotMatch(formReview, /createManyNotifications/)
  assert.match(formReply, /actorId: null/)
  assert.match(notificationUi, /item\.actorUid === null/)
  assert.match(notificationUi, /siteLogoUrl/)
  assert.match(formReply, /senderUserId: guard\.user!\.id/)
})

test('Topic Activity V2 additive schema preserves every existing activity field and historical migration', () => {
  // Keep Topic's historical schema guard while explicitly allowing this
  // feature's separate, reviewable concert models and enums.
  const gitOptions = { cwd: root, encoding: 'utf8' as const }
  const migrations = execFileSync('git', ['diff', '--name-only', 'cbc22ce4d0feac91aae124205780c6ae3ac2b871', '--',
    'prisma/migrations/20261005120000_add_topic_activity_system',
    'prisma/migrations/20261005150000_add_topic_activity_forms_replies',
  ], gitOptions)
  assert.equal(migrations.trim(), '')
  const after = read('prisma/schema.prisma')
  const blocks = (schema: string) => new Map([...schema.replace(/\r\n/g, '\n').matchAll(/^(?:model|enum) (\w+) \{([\s\S]*?)^\}/gm)].map((match) => [match[1], match[2].split('\n').map((line) => line.trim().replace(/\s+/g, ' ')).filter(Boolean)]))
  const currentMainSha = '80b62a5938aba4d2b50075ed0ed55da169c94f4d'
  const currentMainBlocks = blocks(execFileSync('git', ['show', `${currentMainSha}:prisma/schema.prisma`], gitOptions))
  const approvedSourceBlocks = blocks(execFileSync('git', ['show',
    'cbc22ce4d0feac91aae124205780c6ae3ac2b871:prisma/schema.prisma'], gitOptions))
  const newBlocks = blocks(after)
  // Exact reviewed expansion for private duration events. All other models,
  // fields, indexes and historical migration bytes retain the original guard.
  const originalMusicFields = currentMainBlocks.get('MusicPlayRecord')!
  const reviewedMusicFields = originalMusicFields.flatMap((field) => {
    if (field === 'playedAt DateTime @default(now())') return [field,
      'source MusicPlaySource @default(ONLINE)', 'eventId String? @db.VarChar(191)',
      'startedAt DateTime?', 'endedAt DateTime?']
    if (field === 'trackId String') return ['trackId String?']
    if (field === 'MusicTrack MusicTrack @relation(fields: [trackId], references: [id], onDelete: Cascade)') {
      return ['MusicTrack MusicTrack? @relation(fields: [trackId], references: [id], onDelete: Cascade)']
    }
    return [field]
  }).concat(['@@index([userId, source, playedAt])', '@@index([userId, startedAt, endedAt])',
    '@@unique([userId, eventId], map: "MusicPlayRecord_userId_eventId_key")'])
  assert.deepEqual(newBlocks.get('MusicPlayRecord'), reviewedMusicFields, 'only reviewed listening fields and nullable track relation differ')
  assert.deepEqual(newBlocks.get('MusicPlaySource'), ['ONLINE', 'LOCAL'])
  const listeningMigration = read('prisma/migrations/20261117110000_add_music_listening_stats/migration.sql')
  assert.match(listeningMigration, /MODIFY `trackId` VARCHAR\(191\) NULL/)
  assert.match(listeningMigration, /ENUM\('ONLINE', 'LOCAL'\) NOT NULL DEFAULT 'ONLINE'/)
  assert.match(listeningMigration, /ADD UNIQUE INDEX `MusicPlayRecord_userId_eventId_key` \(`userId`, `eventId`\)/)
  assert.doesNotMatch(listeningMigration, /\b(?:DROP|TRUNCATE|DELETE|RENAME)\b/i)
  // Preserve every field already on current main, while separately ensuring
  // the reviewed V2 source fields remain present. Comparing cbc directly to
  // current main would incorrectly reject unrelated additive fields added later.
  // PROFILE_EXPERIENCE_V1_2 only names the existing UserPostGroup relation so a
  // second cover relation can coexist; columns, FK and onDelete stay identical.
  const namedRelationEquivalents: Record<string, Record<string, string>> = {
    // The explicitly reviewed registration lifecycle replaces the single-row index with per-attempt uniqueness.
    ActivityRegistration: {
      '@@unique([activityId, userId])': '@@unique([activityId, userId, registrationAttempt], map: "ActivityRegistration_activityId_userId_attempt_key")',
    },
    Post: {
      'UserPostGroup UserPostGroup? @relation(fields: [userPostGroupId], references: [id], onDelete: SetNull)':
        'UserPostGroup UserPostGroup? @relation("UserPostGroupPosts", fields: [userPostGroupId], references: [id], onDelete: SetNull)',
    },
    UserPostGroup: {
      'Post Post[]': 'Post Post[] @relation("UserPostGroupPosts")',
    },
  }
  for (const [name, fields] of currentMainBlocks) {
    assert.ok(newBlocks.has(name), `existing model/enum ${name} retained`)
    if (name === 'MusicPlayRecord') continue // Exact full model comparison above.
    for (const field of fields) {
      const equivalent = namedRelationEquivalents[name]?.[field]
      assert.ok(
        newBlocks.get(name)!.includes(field) || (equivalent ? newBlocks.get(name)!.includes(equivalent) : false),
        `existing field/index unchanged: ${name}.${field}`,
      )
    }
  }
  const v2Models = ['TopicActivityPollVote', 'TopicActivityRewardEntry', 'TopicActivityTestAttempt',
    'TopicActivityLottery', 'TopicActivityLotteryEligibility', 'TopicActivityLotteryDraw', 'TopicActivityLotterySlot',
    'TopicActivityLotteryShipping', 'TopicActivityLotteryNotice', 'TopicActivityLotteryAudit']
  const concertSchemaBlocks = [
    'ConcertEvent', 'ConcertShow', 'ConcertTimelineEvent', 'ConcertShowMark',
    'ConcertTutorial', 'ConcertReminderSubscription', 'ConcertEventStatus',
    'ConcertShowStatus', 'ConcertTimelineType', 'ConcertTutorialType',
    'ConcertTutorialStatus', 'ConcertReminderTargetType',
  ]
  for (const name of v2Models) {
    const approvedFields = approvedSourceBlocks.get(name)
    assert.ok(approvedFields, `approved V2 source contains ${name}`)
    for (const field of approvedFields) assert.ok(newBlocks.get(name)?.includes(field), `approved V2 field retained: ${name}.${field}`)
  }
  const syncFields = newBlocks.get('SocialSyncState')
  assert.ok(syncFields, 'Instagram sync state model retained')
  assert.equal(syncFields.filter((field) => field === 'leaseGeneration BigInt @default(0)').length, 1, 'only the reviewed lease generation field is added')

  const restoredHistoricalFields = new Map<string, string[]>([
    ['CantoneseQuestion', ['learnerProgress CantoneseLearnerQuestionProgress[]']],
    ['Post', ['ProfilePostViewHistory ProfilePostViewHistory[]']],
    ['User', ['ProfilePostViewHistory ProfilePostViewHistory[]', 'CantoneseQuestionProgress CantoneseLearnerQuestionProgress[]']],
    ['UserPrivacySetting', ['showFavorites Boolean @default(true)']],
  ])
  for (const [name, fields] of restoredHistoricalFields) {
    for (const field of fields) {
      assert.ok(newBlocks.get(name)?.includes(field), `restored historical schema field retained: ${name}.${field}`)
    }
  }
  const restoredHistoricalModels = new Map<string, string[]>([
    ['CantoneseLearnerQuestionProgress', [
      'id String @id @default(cuid())',
      'userId String',
      'questionId String @db.VarChar(191)',
      'attemptCount Int @default(0)',
      'correctCount Int @default(0)',
      'wrongCount Int @default(0)',
      'consecutiveCorrect Int @default(0)',
      'mastery String @default("NEW") @db.VarChar(16)',
      'lastWrongAt DateTime?',
      'lastCorrectAt DateTime?',
      'lastAnsweredAt DateTime?',
      'lastAnswerCorrect Boolean @default(false)',
      'lastWrongAnswer Json?',
      'createdAt DateTime @default(now())',
      'updatedAt DateTime @updatedAt',
      'user User @relation(fields: [userId], references: [id], onDelete: Cascade)',
      'question CantoneseQuestion @relation(fields: [questionId], references: [externalId], onDelete: Cascade)',
      '@@unique([userId, questionId])',
      '@@index([userId, mastery, lastWrongAt])',
      '@@index([questionId])',
    ]],
    ['ProfilePostViewHistory', [
      'id String @id @default(cuid())',
      'userId String',
      'postId String',
      'viewedAt DateTime @default(now())',
      'User User @relation(fields: [userId], references: [id], onDelete: Cascade)',
      'Post Post @relation(fields: [postId], references: [id], onDelete: Cascade)',
      '@@unique([userId, postId])',
      '@@index([userId, viewedAt])',
      '@@index([postId])',
    ]],
  ])
  for (const [name, fields] of restoredHistoricalModels) {
    assert.deepEqual(newBlocks.get(name), fields, `restored historical model ${name} matches its recorded schema`)
  }
  const restoredMigrations = [
    {
      name: '20261022090000_profile_mobile_contract',
      blobSha: '01f80ce19b9ae170834235bc93c46ee24b519c71',
    },
    {
      name: '20261023090000_cantonese_question_progress',
      blobSha: '7ce5b245114bb12e48969f28f21761b446f39233',
    },
  ]
  for (const migration of restoredMigrations) {
    const file = `prisma/migrations/${migration.name}/migration.sql`
    const actualBlobSha = execFileSync('git', ['hash-object', file], gitOptions).trim()
    assert.equal(actualBlobSha, migration.blobSha, `restored historical migration retains its recorded blob: ${migration.name}`)
  }

  const comparableBlocks = new Map(newBlocks)
  const lifecycleField = 'PostDraftLifecycle PostDraftLifecycle[]'
  const draftOwnerFields = comparableBlocks.get('User')!
  assert.equal(draftOwnerFields.filter(field => field === lifecycleField).length, 1)
  comparableBlocks.set('User', draftOwnerFields.filter(field => field !== lifecycleField))
  assert.deepEqual(comparableBlocks.get('PostDraftLifecycle'), [
    'id String @id @db.VarChar(64)', 'userId String', 'version Int @default(1)', 'state String @default("ACTIVE") @db.VarChar(16)',
    'payload String @db.MediumText', 'postId String? @unique', 'createdAt DateTime @default(now())', 'updatedAt DateTime @updatedAt',
    'User User @relation(fields: [userId], references: [id], onDelete: Cascade)', '@@index([userId, state, updatedAt, id])',
  ])
  const lifecycleSql = read('prisma/migrations/20261219210000_post_draft_lifecycle/migration.sql').replace(/\r\n/g, '\n')
  assert.equal(createHash('sha256').update(lifecycleSql).digest('hex'), '4b0c16046b4f0ec407803595a2f9de336af227a7612dbb725aaa20ed58d07867')
  comparableBlocks.delete('PostDraftLifecycle')
  const enrollmentField = 'PostDraftLifecycleEnrollment PostDraftLifecycleEnrollment?'
  assert.equal(comparableBlocks.get('User')!.filter(field=>field===enrollmentField).length,1)
  comparableBlocks.set('User', comparableBlocks.get('User')!.filter(field=>field!==enrollmentField))
  assert.deepEqual(comparableBlocks.get('PostDraftLifecycleEnrollment'), [
    'userId String @id', 'enrolledAt DateTime @default(now())', 'User User @relation(fields: [userId], references: [id], onDelete: Cascade)',
  ])
  comparableBlocks.delete('PostDraftLifecycleEnrollment')
  const enrollmentSql = read('prisma/migrations/20261223090000_post_draft_lifecycle_enrollment/migration.sql').replace(/\r\n/g, '\n')
  assert.equal(createHash('sha256').update(enrollmentSql).digest('hex'), '3668a01080a7faeff4e2a1b3daadf2c0799e7e506f95300109accd68cda6c05b')
  // Composer media order is exactly two nullable JSON additions; the original schema checks still apply to everything else.
  for (const model of ['WebPostVideoSubmission', 'PostDraft']) {
    const fields = comparableBlocks.get(model)!
    assert.equal(fields.filter((field) => field === 'mediaOrder Json?').length, 1, model)
    comparableBlocks.set(model, fields.filter((field) => field !== 'mediaOrder Json?'))
  }
  const mediaOrderSql = read('prisma/migrations/20261217043000_composer_media_intent_order/migration.sql').replace(/\r\n/g, '\n')
  assert.equal(createHash('sha256').update(mediaOrderSql).digest('hex'), '6c3e384f52730823f72622215af06dba9bb2930d4270ebdccd230dcff5b1164c')
  // Independently validate the older cloud draft publication settings and video ID columns.
  const postDraftFields = currentMainBlocks.get('PostDraft')!
  const newPostDraftFields = comparableBlocks.get('PostDraft')!
  assert.equal(newPostDraftFields.filter(field => field === 'publishSettings Json?').length, 1)
  assert.equal(newPostDraftFields.filter(field => field === 'videoAssetIds Json?').length, 1)
  assert.deepEqual(newPostDraftFields.filter(field => field !== 'publishSettings Json?' && field !== 'videoAssetIds Json?'), postDraftFields)
  assert.equal(read('prisma/migrations/20261213201000_add_post_draft_video_asset_ids/migration.sql').trim(),
    'ALTER TABLE `PostDraft` ADD COLUMN `videoAssetIds` JSON NULL;')
  const draftSettingsMigration = read('prisma/migrations/20261209050000_add_post_draft_publish_settings/migration.sql')
  assert.equal(draftSettingsMigration.trim(), 'ALTER TABLE `PostDraft` ADD COLUMN `publishSettings` JSON NULL;')
  comparableBlocks.set('PostDraft', postDraftFields)
  // Entertainment themes add one nullable display preference. All older fields stay exact.
  const newDisplayPreferences = comparableBlocks.get('UserDisplayPreference')!
  const entertainmentThemeField = 'entertainmentTheme String? @db.VarChar(24)'
  assert.equal(newDisplayPreferences.filter(field => field === entertainmentThemeField).length, 1)
  const themeMigration = read('prisma/migrations/20261209060000_add_entertainment_theme/migration.sql')
    .split(/\r?\n/).filter(line => !line.startsWith('--')).join('\n').trim()
  assert.equal(themeMigration, 'ALTER TABLE `UserDisplayPreference` ADD COLUMN `entertainmentTheme` VARCHAR(24) NULL;')
  const decorationThemeField = 'decoration Json?'
  assert.equal(newDisplayPreferences.filter(field => field === decorationThemeField).length, 1)
  const decorationMigration = read('prisma/migrations/20261209070000_add_site_decoration_preference/migration.sql')
    .split(/\r?\n/).filter(line => !line.startsWith('--')).join('\n').trim()
  assert.equal(decorationMigration, 'ALTER TABLE `UserDisplayPreference` ADD COLUMN `decoration` JSON NULL;')
  comparableBlocks.set('UserDisplayPreference', newDisplayPreferences.filter(field =>
    field !== entertainmentThemeField && field !== decorationThemeField))
  // Explicit additive DM counters; historic messages continue to have a NULL sequence.
  const directReadFields = new Map<string, string[]>([
    ['Conversation', ['lastMessageSequence BigInt @default(0)']],
    ['ConversationParticipant', ['lastReadSequence BigInt @default(0)', 'clearedSequence BigInt @default(0)']],
    ['DirectMessage', ['sequence BigInt?', '@@unique([conversationId, sequence])']],
  ])
  for (const [model, fields] of directReadFields) {
    const actual = comparableBlocks.get(model)!
    for (const field of fields) assert.equal(actual.filter((value) => value === field).length, 1)
    comparableBlocks.set(model, actual.filter((field) => !fields.includes(field)))
  }
  const directReadSql = read('prisma/migrations/20261209090000_add_direct_conversation_read_sequence/migration.sql')
    .split(/\r?\n/).filter((line) => !line.startsWith('--')).join(' ').replace(/\s+/g, ' ').trim()
  assert.equal(directReadSql, 'ALTER TABLE `Conversation` ADD COLUMN `lastMessageSequence` BIGINT NOT NULL DEFAULT 0; ALTER TABLE `ConversationParticipant` ADD COLUMN `lastReadSequence` BIGINT NOT NULL DEFAULT 0, ADD COLUMN `clearedSequence` BIGINT NOT NULL DEFAULT 0; ALTER TABLE `DirectMessage` ADD COLUMN `sequence` BIGINT NULL, ADD UNIQUE INDEX `DirectMessage_conversationId_sequence_key`(`conversationId`, `sequence`);')
  comparableBlocks.set('MusicPlayRecord', originalMusicFields)
  comparableBlocks.delete('MusicPlaySource')
  comparableBlocks.set('SocialSyncState', syncFields.filter((field) => field !== 'leaseGeneration BigInt @default(0)'))
  for (const [name, fields] of restoredHistoricalFields) {
    comparableBlocks.set(name, comparableBlocks.get(name)!.filter((field) => !fields.includes(field)))
  }
  comparableBlocks.delete('CantoneseLearnerQuestionProgress')
  comparableBlocks.delete('ProfilePostViewHistory')
  const memoirRelations = {
    Activity: ['annualMemoirConfig AnnualMemoirConfig?', 'annualMemoirReservations AnnualMemoirReservation[]', 'annualMemoirSnapshots AnnualMemoirSnapshot[]'],
    User: ['annualMemoirReservations AnnualMemoirReservation[]', 'annualMemoirSnapshots AnnualMemoirSnapshot[]'],
  }
  for (const [model, fields] of Object.entries(memoirRelations)) {
    assert.deepEqual(comparableBlocks.get(model)!.filter((field) => field.startsWith('annualMemoir')), fields)
    comparableBlocks.set(model, comparableBlocks.get(model)!.filter((field) => !fields.includes(field)))
  }
  for (const name of ['AnnualMemoirConfig', 'AnnualMemoirReservation', 'AnnualMemoirSnapshot']) {
    assert.ok(comparableBlocks.delete(name), `required memoir model retained: ${name}`)
  }
  const memoirMigration = read('prisma/migrations/20261121120000_add_annual_memoir/migration.sql')
  assert.doesNotMatch(memoirMigration, /\b(?:DROP|RENAME|TRUNCATE|DELETE\s+FROM|UPDATE\s+`)\b/i)
  assert.match(memoirMigration, /UNIQUE INDEX `AnnualMemoirReservation_activityId_userId_key`/)
  assert.match(memoirMigration, /UNIQUE INDEX `AnnualMemoirSnapshot_userId_year_key`/)
  const pointActions = currentMainBlocks.get('PointActionType')!
  assert.deepEqual(comparableBlocks.get('PointActionType'), [...pointActions, 'SHUN_STEAL', 'SHUN_RECOVERY', 'SHUN_COMPENSATION',
    // V5 approved additive value: the platform-funded capture bonus.
    '/// Platform-funded bonus paid on top of a successful capture. Never debits the',
    "/// caught player and never draws on another player's balance.",
    'SHUN_BONUS',
    // Leaderboard automatic rewards approved additive values.
    '/// Automatic leaderboard weekly reward (entertainment / comment / aspirin).',
    'LEADERBOARD_WEEKLY_REWARD',
    '/// Automatic entertainment leaderboard monthly extra reward.',
    'LEADERBOARD_MONTHLY_REWARD',
    // Market ledger actions are appended; every historical enum ordinal above is unchanged.
    'AVATAR_FRAME_PURCHASE','AVATAR_FRAME_RENEWAL','AVATAR_FRAME_CREATOR_SETTLEMENT','SHUN_ITEM_PACK_PURCHASE'])
  comparableBlocks.set('PointActionType', pointActions)
  const packActions = ['GUESS_AFFECTION', 'TRUST', 'SORRY_THANK_YOU']
  const itemCodes = newBlocks.get('ShunItemCode')!
  assert.deepEqual(itemCodes.slice(-3), packActions)
  comparableBlocks.set('ShunItemCode', itemCodes.slice(0, -3))
  const itemEvents = newBlocks.get('ShunItemEventType')!
  assert.equal(itemEvents.at(-1), 'PACK_AWARD')
  comparableBlocks.set('ShunItemEventType', itemEvents.slice(0, -1))
  const packRelation = 'ShunItemPackPurchase ShunItemPackPurchase[]'
  const packUserFields = comparableBlocks.get('User')!
  assert.equal(packUserFields.filter((field) => field === packRelation).length, 1)
  comparableBlocks.set('User', packUserFields.filter((field) => field !== packRelation))
  const challengeUserRelations = [
    'ShunExclusiveChallengesSent ShunExclusiveChallenge[] @relation("ShunExclusiveChallengeActor")',
    'ShunExclusiveChallengesReceived ShunExclusiveChallenge[] @relation("ShunExclusiveChallengeTarget")',
  ]
  const challengeUserFields = comparableBlocks.get('User')!
  for (const field of challengeUserRelations) assert.equal(challengeUserFields.filter(row => row === field).length, 1)
  comparableBlocks.set('User', challengeUserFields.filter(field => !challengeUserRelations.includes(field)))
  // Digests of the separately reviewed, immutable 97760e99 candidate blocks.
  const approvedShun = [
    ['ShunExclusiveChallenge', '9d0a6ce932ef7cd08f7640acf707d6d515f3ec1644348152856e5c2aa42bd4fb'],
    ['ShunExclusiveChallengeKind', 'a273b72711bae1b097be474b3cd2ecdb59ddc532cf65a66d52d1eb93212e445f'],
    ['ShunExclusiveChallengeStatus', '86b3538fef3d24a6e1ca177621dd1bf9f41d082ef384b06a45f5044962a06a67'],
    ['ShunEscrowMovement', 'ced742e65c57a6acda5d7b73430aa508c016dc28155453c7cf0a13b7a7e3d5b9'],
    ['ShunDefenseReceipt', 'cb99cbba75bad8ca8bdaff2d42ad68cd21bae503ea21a94e01219e2b7b558957'],
    ['ShunItemPackPurchase', '7b5c4335507699436043e0af98c85b3dd4e779be0c5ae3b52de8ca8a6b024ca4'],
  ]
  for (const [name, digest] of approvedShun) {
    assert.equal(createHash('sha256').update(JSON.stringify(newBlocks.get(name) ?? null)).digest('hex'), digest, name)
    assert.ok(comparableBlocks.delete(name))
  }
  for (const [name, digest] of [
    ['20261210185000_add_shun_item_pack_purchase', '315c43c6f0f9b076e28350eca03c6bb9f9785923dbb5c6d7ea2ebdfc882c08d6'],
    ['20261210204000_add_shun_exclusive_challenge', 'b9df8b1845f65a7e7ad7bcf14f57c6ddf6b6ccf2637f2f5be6f837095d9c2830'],
  ]) {
    assert.equal(createHash('sha256').update(readFileSync(join(root, 'prisma/migrations', name, 'migration.sql'))).digest('hex'), digest, name)
  }
  // Leaderboard automatic reward additive models (config / run gate / cap / audit).
  for (const name of ['LeaderboardRewardSettings', 'LeaderboardSettlementRun', 'LeaderboardWeeklyCapUsage',
    'LeaderboardRewardGrant', 'LeaderboardBadgeGrant']) {
    assert.ok(comparableBlocks.delete(name), `leaderboard reward model registered: ${name}`)
  }
  for (const name of ['ShunMasterSettings', 'ShunMasterMember', 'ShunMasterConsent', 'ShunMasterProtection', 'ShunMasterRound',
    'ShunMasterAnonymousLetter']) {
    assert.ok(comparableBlocks.delete(name), `required Shun Master model retained: ${name}`)
  }
  // V5 approved additive model: the signed counter note left by a capturer.
  assert.ok(comparableBlocks.delete('ShunMasterCaptureLetter'), 'V5 capture counter note model registered')
  // V5 approved additive BadgeRuleType values: the three cumulative Shun rules.
  const badgeRuleTypes = currentMainBlocks.get('BadgeRuleType')!
  assert.deepEqual(comparableBlocks.get('BadgeRuleType'), [...badgeRuleTypes,
    '/// Cumulative registration fee successfully taken through Shun Master.',
    'SHUN_STOLEN_TOTAL',
    '/// Cumulative registration fee taken away from this user through Shun Master.',
    'SHUN_VICTIM_TOTAL',
    '/// Cumulative registration fee actually recovered by a successful capture.',
    '/// The platform bonus is deliberately excluded from this metric.',
    'SHUN_RECOVERED_TOTAL', 'PRESCRIPTION_AMOUNT_DRAW_COUNT'])
  comparableBlocks.set('BadgeRuleType', badgeRuleTypes)
  // V4.1 approved additive field: the irreversible Shun Master opt-out. It is a
  // nullable column (no history rewrite), registered here exactly like the
  // other reviewed additive fields so the snapshot guard still rejects anything
  // genuinely unapproved.
  const optOutField = 'permanentlyOptedOutAt DateTime?'
  assert.ok(newBlocks.get('User')?.includes(optOutField), 'approved permanent opt-out field retained')
  const userFields = comparableBlocks.get('User')!
  const optOutCommentLines = userFields.filter((field) =>
    field.startsWith('/// Permanent, irreversible opt-out') || field.startsWith('/// user participates by default'))
  assert.equal(optOutCommentLines.length, 2, '新增字段必须带不可撤销说明注释')
  comparableBlocks.set('User', userFields.filter((field) =>
    field !== optOutField && !optOutCommentLines.includes(field)))
  // Mobile push delivery is an approved additive schema change: two enums and
  // two new tables only, no edits to any pre-existing block.
  for (const name of ['MobilePushTokenStatus', 'MobilePushToken', 'MobilePushDeliveryStatus', 'MobilePushDelivery']) {
    assert.ok(comparableBlocks.delete(name), `mobile push schema block registered: ${name}`)
  }
  // V4.2 changes are independently checked against their exact additive footprint.
  for (const [model, index] of [
    ['DirectMessage', '@@index([type, createdAt, id], map: "DirectMessage_shun_share_scan_idx")'],
    ['GrowthTaskCompletion', '@@index([createdAt, id], map: "GrowthTaskCompletion_shun_scan_idx")'],
  ] as const) {
    const fields = comparableBlocks.get(model)!
    assert.equal(fields.filter((field) => field === index).length, 1)
    comparableBlocks.set(model, fields.filter((field) => field !== index))
  }
  for (const [model, relation] of [
    ['ShunItemConfigVersion', 'giftIntents ShunItemGiftIntent[]'],
    ['ShunItemGift', 'intent ShunItemGiftIntent?'],
  ] as const) {
    const fields = comparableBlocks.get(model)!
    assert.equal(fields.filter((field) => field === relation).length, 1)
    comparableBlocks.set(model, fields.filter((field) => field !== relation))
  }
  // V4.2.1 approved additive footprint: dual gift reward. Nothing pre-existing
  // is edited — one enum value, one nullable intent column, one nullable gift
  // column plus its relation, and one history index. Registered explicitly so
  // any other unapproved schema change is still rejected below.
  comparableBlocks.set('ShunItemEventType', comparableBlocks.get('ShunItemEventType')!
    .filter((value) => value !== 'GIFT_REWARD' && value !== 'ADMIN_GRANT'))
  assert.ok(newBlocks.get('ShunItemEventType')?.includes('GIFT_REWARD'), 'V4.2.1 gift reward event registered')
  assert.ok(newBlocks.get('ShunItemEventType')?.includes('ADMIN_GRANT'), 'V4.2.3 admin grant event registered')
  // V4.2.3 approved additive footprint: three tables for the admin batch grant.
  // Nothing pre-existing is edited; the enum value above is the only other change.
  for (const model of ['ShunItemGrantTask', 'ShunItemGrantTaskItem', 'ShunItemGrant']) {
    assert.ok(comparableBlocks.delete(model), `V4.2.3 admin grant model registered: ${model}`)
    assert.ok(newBlocks.has(model), `V4.2.3 admin grant model present: ${model}`)
  }
  comparableBlocks.set('ShunItemGiftIntent', comparableBlocks.get('ShunItemGiftIntent')!
    .filter((field) => field !== 'senderCode ShunItemCode?'))
  comparableBlocks.set('ShunItemGift', comparableBlocks.get('ShunItemGift')!.filter((field) =>
    field !== 'rewardEntryId String? @unique'
    && field !== 'rewardEntry ShunItemEntry? @relation("ShunItemGiftReward", fields: [rewardEntryId], references: [id])'))
  comparableBlocks.set('ShunItemEntry', comparableBlocks.get('ShunItemEntry')!.filter((field) =>
    field !== 'rewardedGift ShunItemGift? @relation("ShunItemGiftReward")'
    && field !== '@@index([userId, type, createdAt])'))
  for (const [name, required] of [
    ['ShunItemGiftIntent', 'senderCode ShunItemCode?'],
    ['ShunItemGift', 'rewardEntryId String? @unique'],
    ['ShunItemEntry', '@@index([userId, type, createdAt])'],
  ] as const) {
    assert.ok(newBlocks.get(name)?.includes(required), `V4.2.1 additive field registered: ${name}.${required}`)
  }
  for (const model of ['ShunItemGiftIntent', 'ShunItemGiftIntentStatus']) {
    assert.ok(comparableBlocks.delete(model), `required gift intent schema block retained: ${model}`)
  }
  const approvedShunItems = blocks(execFileSync('git', ['show',
    '1d5a266a833fb99c843900eb5dd96f7c0865ff60:prisma/schema.prisma'], { encoding: 'utf8' }))
  for (const name of ['ShunItemCode', 'ShunItemEventType', 'ShunItemConfigVersion', 'ShunItemDefinition',
    'ShunItemInventory', 'ShunItemPending', 'ShunItemEntry', 'ShunItemDaily', 'ShunItemDailyCounter',
    'ShunItemWeeklyGrant', 'ShunItemGift', 'ShunItemRoundEffect', 'ShunItemRewardEvent']) {
    assert.ok(approvedShunItems.has(name), `approved Shun V4.2 source contains ${name}`)
    assert.deepEqual(comparableBlocks.get(name), approvedShunItems.get(name), `Shun V4.2 schema block retained: ${name}`)
    comparableBlocks.delete(name)
  }
  // Live Photo Web additive footprint: one media table, one status enum, one
  // media enum value and nullable PostMedia/User relations. The asset id is
  // also encoded in the controlled URL so legacy databases can still read.
  for (const name of ['LivePhotoAsset', 'LivePhotoAssetStatus']) {
    assert.ok(newBlocks.has(name), `live photo schema block present: ${name}`)
    assert.ok(comparableBlocks.delete(name), `live photo schema block registered: ${name}`)
  }
  comparableBlocks.set('MediaType', comparableBlocks.get('MediaType')!.filter((value) => value !== 'LIVE_PHOTO'))
  assert.ok(newBlocks.get('MediaType')?.includes('LIVE_PHOTO'))
  comparableBlocks.set('PostMedia', comparableBlocks.get('PostMedia')!.filter((field) =>
    field !== 'livePhotoId String?'
    && field !== 'LivePhoto LivePhotoAsset? @relation(fields: [livePhotoId], references: [id], onDelete: SetNull)'
    && field !== '@@index([livePhotoId])'))
  comparableBlocks.set('User', comparableBlocks.get('User')!.filter((field) =>
    field !== 'LivePhotoAssets LivePhotoAsset[] @relation("LivePhotoAssetOwner")'))
  // Profile V2.1 additive footprint: one visibility enum and one nullable-free
  // Post audience column. All other Post fields and indexes stay guarded.
  assert.ok(comparableBlocks.delete('PostVisibility'), 'PostVisibility enum registered')
  comparableBlocks.set('Post', comparableBlocks.get('Post')!.filter((field) =>
    field !== 'visibility PostVisibility @default(PUBLIC)'
    && field !== '@@index([authorId, visibility, isDeleted, createdAt])'))
  // FRIEND_RELATION_V3 additive footprint: one quota table plus two User
  // relation arrays. Nothing pre-existing is edited or removed.
  assert.ok(newBlocks.has('OpeningMessageQuota'), 'V3 opening message quota model registered')
  assert.ok(comparableBlocks.delete('OpeningMessageQuota'), 'V3 opening message quota model registered')
  comparableBlocks.set('User', comparableBlocks.get('User')!.filter((field) =>
    !field.startsWith('OpeningMessageQuota_OpeningMessageQuota_')))
  // PROFILE_SOCIAL_VISIBILITY_PRIVACY_V1 additive footprint: one boolean column
  // on UserPrivacySetting. Default false preserves historical public behaviour.
  const socialPrivacyField = 'hideSocialConnections Boolean @default(false)'
  assert.ok(newBlocks.get('UserPrivacySetting')?.includes(socialPrivacyField), 'social privacy field present')
  comparableBlocks.set('UserPrivacySetting', comparableBlocks.get('UserPrivacySetting')!.filter((field) =>
    field !== socialPrivacyField))
  // Official avatar frame codes extend only the campaign reference and append one reward enum value.
  const previousRedemption = blocks(execFileSync('git', ['show', 'b85b90eced1e3685f03646d04c7e5286ef1721f2:prisma/schema.prisma'], gitOptions))
  const campaignFields = newBlocks.get('RedemptionCampaign')!
  const frameReference = 'avatarFrameId String? @db.VarChar(191)'
  assert.equal(campaignFields.filter((field) => field === frameReference).length, 1)
  assert.deepEqual(campaignFields.filter((field) => field !== frameReference), previousRedemption.get('RedemptionCampaign'))
  assert.deepEqual(newBlocks.get('RedemptionRewardType'), [...previousRedemption.get('RedemptionRewardType')!, 'AVATAR_FRAME'])
  assert.deepEqual(newBlocks.get('RedemptionCode'), previousRedemption.get('RedemptionCode'))
  assert.deepEqual(newBlocks.get('RedemptionRecord'), previousRedemption.get('RedemptionRecord'))
  assert.equal(read('prisma/migrations/20261206134000_add_official_avatar_frame_offer/migration.sql').trim(),
    'ALTER TABLE `AvatarFrame` ADD COLUMN `officialOffer` JSON NULL;')
  assert.equal(read('prisma/migrations/20261206153500_redemption_avatar_frame_reward/migration.sql').trim(),
    "ALTER TABLE `RedemptionCampaign`\n  MODIFY COLUMN `rewardType` ENUM('BADGE', 'POINTS', 'BADGE_AND_POINTS', 'AVATAR_FRAME') NOT NULL,\n  ADD COLUMN `avatarFrameId` VARCHAR(191) NULL;")
  // ECFC_REDEMPTION_CENTER_V1 additive footprint: three new tables plus four
  // enums. No existing table or column is altered.
  for (const name of [
    'RedemptionCampaign', 'RedemptionCode', 'RedemptionRecord',
    'RedemptionCampaignStatus', 'RedemptionRewardType', 'RedemptionCodeStatus', 'RedemptionGrantStatus',
  ]) {
    assert.ok(newBlocks.has(name), `redemption center schema block present: ${name}`)
    assert.ok(comparableBlocks.delete(name), `redemption center schema block registered: ${name}`)
  }
  // PROFILE_EXPERIENCE_V1_2 additive footprint: one nullable cover column on
  // UserPostGroup, one back-reference on Post, and explicit names on the two
  // existing UserPostGroup relations. Columns/FK/onDelete are unchanged.
  const v12PostRelation = 'UserPostGroup UserPostGroup? @relation("UserPostGroupPosts", fields: [userPostGroupId], references: [id], onDelete: SetNull)'
  const originalPostRelation = 'UserPostGroup UserPostGroup? @relation(fields: [userPostGroupId], references: [id], onDelete: SetNull)'
  const v12CoverBackref = 'coverOfGroup UserPostGroup[] @relation("UserPostGroupCover")'
  const v12CoverField = 'coverPostId String?'
  const v12CoverRelation = 'CoverPost Post? @relation("UserPostGroupCover", fields: [coverPostId], references: [id], onDelete: SetNull)'
  assert.ok(newBlocks.get('Post')?.includes(v12CoverBackref), 'V1.2 Post cover back-reference present')
  assert.ok(newBlocks.get('UserPostGroup')?.includes(v12CoverField), 'V1.2 cover column present')
  assert.ok(newBlocks.get('UserPostGroup')?.includes(v12CoverRelation), 'V1.2 cover relation present')
  comparableBlocks.set('Post', comparableBlocks.get('Post')!.flatMap((field) => {
    if (field === v12CoverBackref) return []
    if (field === v12PostRelation) return [originalPostRelation]
    return [field]
  }))
  comparableBlocks.set('UserPostGroup', comparableBlocks.get('UserPostGroup')!.flatMap((field) => {
    if (field.startsWith('//') || field === v12CoverField || field === v12CoverRelation) return []
    if (field === 'Post Post[] @relation("UserPostGroupPosts")') return ['Post Post[]']
    return [field]
  }))
  // DAILY_PRESCRIPTION_THEME_SELECTOR_V1_1 additive footprint: one new
  // per-user preference table, one enum and one User back-reference. No
  // prescription, reward or point table is touched by the migration.
  const themeModels = new Map([
    ['UserDisplayPreference', [
      'id String @id @default(cuid())',
      'userId String @unique',
      'dailyPrescriptionTheme DailyPrescriptionTheme @default(CLASSIC)',
      'createdAt DateTime @default(now())',
      'updatedAt DateTime @updatedAt',
      'User User @relation(fields: [userId], references: [id], onDelete: Cascade)',
    ]],
    ['DailyPrescriptionTheme', ['CLASSIC', 'CLINIC_MINIMAL']],
  ])
  for (const [name, fields] of themeModels) {
    assert.deepEqual(comparableBlocks.get(name), fields, `V1.1 prescription theme block exact: ${name}`)
    assert.ok(comparableBlocks.delete(name), `V1.1 prescription theme block registered: ${name}`)
  }
  // Special prescription is additive: protect normal draw fields and all
  // previous migrations while admitting only the versioned schedule/snapshot.
  const specialDrawFields = [
    'specialRevision Int?', 'specialSongMode String? @db.VarChar(12)',
    'specialFeeMode String? @db.VarChar(12)', 'specialSongId String? @db.VarChar(191)',
    '@@index([dateKey, specialRevision, specialSongId])',
  ]
  for (const [name, approved] of [
    ['EntertainmentDailyDraw', specialDrawFields],
    ['User', ['SpecialPrescriptionReservations SpecialPrescriptionReservation[]']],
  ] as const) {
    const lines = comparableBlocks.get(name)
    assert.ok(lines, name)
    for (const entry of approved) assert.equal(lines.filter((line) => line === entry).length, 1, name + '.' + entry)
    comparableBlocks.set(name, lines.filter((line) => !approved.some((entry) => entry === line)))
  }
  const expectedSpecialPrescriptionModels = new Map([
    ['SpecialPrescriptionDay', [
      'dateKey String @id @db.VarChar(10)', 'revision Int @default(0)',
      'name String? @db.VarChar(120)', 'enabled Boolean @default(false)',
      'songMode String @default("DEFAULT") @db.VarChar(12)', 'songIds Json', 'lyricTitleKeys Json?',
      'feeMode String @default("DEFAULT") @db.VarChar(12)', 'minimum Int?', 'maximum Int?',
      'lockedAt DateTime?', 'createdAt DateTime @default(now())', 'updatedAt DateTime @updatedAt',
      'updatedBy String?', '@@index([revision, dateKey])',
    ]],
    ['SpecialPrescriptionReservation', ["userId String","dateKey String @db.VarChar(10)","revision Int","points Int","songId String?","lyricId String?","lyricText String?","songTitle String?","albumTitle String?","createdAt DateTime @default(now())","User User @relation(fields: [userId], references: [id], onDelete: Cascade)","@@id([userId, dateKey, revision])","@@index([dateKey])"]],
  ])
  for (const [name, model] of expectedSpecialPrescriptionModels) {
    assert.deepEqual(comparableBlocks.get(name), model, name + ' exact additive model')
    assert.ok(comparableBlocks.delete(name))
  }

  // Allow only the explicitly reviewed creator-revenue additions; existing
  // ledger and activity schema still go through the historical comparison.
  const creatorRevenueFields = new Map([
    ['PointLog', ['FrameCreatorWeeklySalary FrameCreatorWeeklySalary?']],
    ['User', ['FrameCreatorWeeklySalaries FrameCreatorWeeklySalary[]']],
    ['FrameRevenueMonth', ['WeeklySalaries FrameCreatorWeeklySalary[]', '@@index([month])']],
  ])
  for (const [name, allowedFields] of creatorRevenueFields) {
    const fields = comparableBlocks.get(name)
    assert.ok(fields, name)
    for (const field of allowedFields) assert.equal(fields.filter(value => value === field).length, 1, name + '.' + field)
    comparableBlocks.set(name, fields.filter(field => !allowedFields.includes(field)))
  }
  for (const [name, digest] of [
    ['FrameSalaryEligibilityTracking', '01643bb307cfa79f25fbaad093d1c5893e3ac662b76fff19171fdae84e2b4958'],
    ['FrameSalaryEligibilityEvent', 'd11973e3f7ca3c7d047044f528a21a832275eab41354ab2043f644b95c3ae527'],
    ['FrameCreatorSalaryPolicy', 'f6ddbcfcc8a659188336300dd875aca12ac1cb6198b215b767244834291e2497'],
    ['FrameCreatorSalaryPeriod', 'b2fe46cb87272b964707fe6b2164d817c510b3c69b2914150789d4aed14ad91a'],
    ['FrameCreatorSalaryRetry', '2caf3a7b62da9e8ea3951147ce7f57f67499568780970d18a019b4e4abf674ff'],
    ['FrameCreatorWeeklySalary', '0ce7deb8f3a6291e4ee916fd9d86bc4bff3e8765cbe4a86f58b02fd08f6fd6af'],
  ]) {
    assert.equal(createHash('sha256').update(JSON.stringify(comparableBlocks.get(name) ?? null)).digest('hex'), digest, name)
    assert.ok(comparableBlocks.delete(name))
  }
  for (const [migration, digest] of [
    ['20261219024500_add_frame_creator_weekly_salary', '4ecdd39d9ca6f67c587a45c229cfded1d92c8ad24bb7db8d4f22cec81e702602'],
    ['20261219030000_add_frame_creator_salary_eligibility', 'ef6d107c664ccde3175f40587ef171052fa633836f52b25305bb7439752ddcc4'],
    ['20261219031000_add_frame_creator_salary_schedule', 'a20a820b5ef6db1db1f1aa0ca9cba3cd7400f24b5d5296273a2e8d6e04cb8b68'],
    ['20261219032000_index_frame_creator_revenue_overview', '871fce8df2c81f9b575ecbb70100f181440ad2d2072e033104b89a69c0e6b61a'],
  ]) {
    const migrationSql = read('prisma/migrations/' + migration + '/migration.sql').replace(/\r\n/g, '\n')
    assert.equal(createHash('sha256').update(migrationSql).digest('hex'), digest, migration)
  }
  // The earlier market exemption does not guard this baseline; pin it explicitly.
  assert.equal(createHash('sha256').update(JSON.stringify(comparableBlocks.get('FrameRevenueMonth'))).digest('hex'),
    'd5b32b1d27afd07d4563aff82bc349f073fab8489e03cadd9d7173e932938c81', 'historical FrameRevenueMonth fields and constraints')
  // ECFC_AVATAR_FRAME_SYSTEM_V1 additive footprint: three new tables (定义 /
  // 获得记录 / 活动奖励配置), three enums, one nullable User column and its
  // relations. No existing avatar column, reward or points table is rewritten.
  // Explicitly approved market extension: no second ownership or equip model.
  const marketRelations:Record<string,string[]>={
    AvatarFrame:['MarketProduct FrameMarketProduct?'],
    UserAvatarFrame:['MarketExchanges FrameMarketExchange[]'],
    StudioProject:['FrameAssetReferences FrameAssetReference[]','FrameSubmissions FrameSubmission[]','FrameMarketProduct FrameMarketProduct?'],
    User:['FrameMarketAssets FrameMarketAsset[]','FrameSubmissions FrameSubmission[]','FrameMarketProducts FrameMarketProduct[]','FrameMarketPurchases FrameMarketExchange[]','FrameRevenueMonths FrameRevenueMonth[]','FrameRevenueAccount FrameRevenueAccount?','FrameRevenueSettlements FrameRevenueSettlement[]'],
    PointLog:['FrameMarketExchange FrameMarketExchange?','FrameRevenueSettlement FrameRevenueSettlement?'],
  }
  for(const [model,fields] of Object.entries(marketRelations)){
    for(const field of fields)assert.equal(newBlocks.get(model)!.filter(value=>value===field).length,1,model+'.'+field)
    newBlocks.set(model,newBlocks.get(model)!.filter(field=>!fields.includes(field)))
    comparableBlocks.set(model,comparableBlocks.get(model)!.filter(field=>!fields.includes(field)))
  }
  const marketMigration=read('prisma/migrations/20261204030000_add_beethoven_frame_market/migration.sql')
  for(const model of ['FrameMarketAsset','FrameSubmission','FrameMarketProduct','FrameMarketRule','FrameMarketExchange','FrameRevenueMonth','FrameRevenueEntry','FrameRevenueAccount','FrameRevenueSettlement','FrameAssetReference']){
    assert.ok(comparableBlocks.delete(model),'market additive model registered: '+model)
    assert.ok(marketMigration.includes('CREATE TABLE `'+model+'`'),'formal market DDL exists: '+model)
  }
  assert.doesNotMatch(marketMigration,/\b(?:DROP|RENAME|TRUNCATE|DELETE\s+FROM)\b/i)
  assert.equal(read('prisma/migrations/20261215193000_add_avatar_frame_effects/migration.sql').trim(),
    'ALTER TABLE `AvatarFrame` ADD COLUMN `effects` JSON NULL;')
  const avatarFrameBlocks: Array<[string, string[]]> = [
    ['AvatarFrame', [
      "id String @id @default(cuid())",
      "name String @db.VarChar(80)",
      "description String? @db.VarChar(500)",
      "imageUrl String @db.VarChar(500)",
      "storageKey String? @db.VarChar(500)",
      "avatarScale Float @default(1)",
      "avatarOffsetX Float @default(0)",
      "avatarOffsetY Float @default(0)",
      "frameScale Float @default(1)",
      "status AvatarFrameStatus @default(ACTIVE)",
      "sortOrder Int @default(0)",
      "defaultValidityType AvatarFrameValidityType @default(PERMANENT)",
      "defaultValidityDays Int?",
      "officialOffer Json?",
      "effects Json?",
      "defaultExpiresAt DateTime?",
      "createdAt DateTime @default(now())",
      "updatedAt DateTime @updatedAt",
      "UserAvatarFrame UserAvatarFrame[]",
      "ActivityReward ActivityAvatarFrameReward[]",
      "@@index([status, sortOrder])",
      "@@index([createdAt])",
    ]],
    ['UserAvatarFrame', [
      "id String @id @default(cuid())",
      "userId String",
      "avatarFrameId String",
      "sourceType String @db.VarChar(32)",
      "sourceId String? @db.VarChar(191)",
      "sourceLabel String? @db.VarChar(120)",
      "grantedAt DateTime @default(now())",
      "expiresAt DateTime?",
      "status UserAvatarFrameStatus @default(ACTIVE)",
      "grantedBy String?",
      "grantReason String? @db.VarChar(500)",
      "grantKey String? @unique @db.VarChar(191)",
      "notifiedAt DateTime?",
      "createdAt DateTime @default(now())",
      "updatedAt DateTime @updatedAt",
      "User User @relation(\"UserAvatarFrameOwner\", fields: [userId], references: [id], onDelete: Cascade)",
      "AvatarFrame AvatarFrame @relation(fields: [avatarFrameId], references: [id], onDelete: Restrict)",
      "GrantedBy User? @relation(\"UserAvatarFrameGrantedBy\", fields: [grantedBy], references: [id], onDelete: SetNull)",
      "EquippedByUsers User[] @relation(\"UserEquippedAvatarFrame\")",
      "@@index([userId, status, expiresAt])",
      "@@index([userId, grantedAt])",
      "@@index([avatarFrameId, status])",
      "@@index([grantedBy, createdAt])",
    ]],
    ['ActivityAvatarFrameReward', [
      "id String @id @default(cuid())",
      "activityId String @unique",
      "avatarFrameId String",
      "enabled Boolean @default(true)",
      "validityType AvatarFrameValidityType @default(PERMANENT)",
      "validityDays Int?",
      "expiresAt DateTime?",
      "allowRepeat Boolean @default(false)",
      "grantAt DateTime?",
      "createdAt DateTime @default(now())",
      "updatedAt DateTime @updatedAt",
      "Activity Activity @relation(fields: [activityId], references: [id], onDelete: Cascade)",
      "AvatarFrame AvatarFrame @relation(fields: [avatarFrameId], references: [id], onDelete: Restrict)",
      "@@index([avatarFrameId])",
      "@@index([enabled, grantAt])",
    ]],
    ['AvatarFrameStatus', [
      "ACTIVE",
      "DISABLED",
    ]],
    ['AvatarFrameValidityType', [
      "PERMANENT",
      "DAYS",
      "FIXED_DATE",
    ]],
    ['UserAvatarFrameStatus', [
      "ACTIVE",
      "EXPIRED",
      "REVOKED",
    ]],
  ]
  for (const [name, fields] of avatarFrameBlocks) {
    const added = name === 'AvatarFrame' ? ['seriesId String?', 'Series AvatarFrameSeries? @relation(fields: [seriesId], references: [id], onDelete: Restrict)', 'SeriesChoices AvatarFrameSeriesChoice[]', '@@index([seriesId])'] : []
    const block = newBlocks.get(name)!
    for(const field of added) assert.equal(block.filter(value=>value===field).length,1)
    assert.deepEqual(block.filter((field) => !field.startsWith('///') && !added.includes(field)), fields, `avatar frame schema block exact: ${name}`)
    assert.ok(comparableBlocks.delete(name), `avatar frame schema block registered: ${name}`)
  }
  const avatarFrameUserFields = new Set([
      "equippedAvatarFrameId String?",
      "UserAvatarFrames UserAvatarFrame[] @relation(\"UserAvatarFrameOwner\")",
      "UserAvatarFramesGrantedBy UserAvatarFrame[] @relation(\"UserAvatarFrameGrantedBy\")",
      "EquippedAvatarFrame UserAvatarFrame? @relation(\"UserEquippedAvatarFrame\", fields: [equippedAvatarFrameId], references: [id], onDelete: SetNull)",
    ])
  assert.ok(newBlocks.get('User')?.includes('equippedAvatarFrameId String?'), 'avatar frame equip column present')
  comparableBlocks.set('User', comparableBlocks.get('User')!.filter((field) => !avatarFrameUserFields.has(field)))
  const avatarFrameActivityFields = new Set([
      "AvatarFrameReward ActivityAvatarFrameReward?",
    ])
  comparableBlocks.set('Activity', comparableBlocks.get('Activity')!.filter((field) => !avatarFrameActivityFields.has(field)))
  const themeUserRelation = 'UserDisplayPreference UserDisplayPreference?'
  assert.ok(newBlocks.get('User')?.includes(themeUserRelation), 'V1.1 preference back-reference present')
  comparableBlocks.set('User', comparableBlocks.get('User')!.filter((field) => field !== themeUserRelation))
  // Profile privacy V2 is additive: require its exact enum and one reviewed column,
  // then keep the historical whole-schema equality for everything else.
  assert.deepEqual(newBlocks.get('ProfilePostWindow'), ['ALL', 'SIX_MONTHS', 'THREE_MONTHS', 'ONE_MONTH', 'THREE_DAYS', 'ONLY_ME'])
  assert.ok(comparableBlocks.delete('ProfilePostWindow'))
  const rangeColumn = 'profilePostWindow ProfilePostWindow @default(ALL)'
  const privacyFields = comparableBlocks.get('UserPrivacySetting')!
  assert.equal(privacyFields.filter((field) => field === rangeColumn).length, 1)
  comparableBlocks.set('UserPrivacySetting', privacyFields.filter((field) => field !== rangeColumn))
  // Sticker-pack lifecycle is additive and must not change review status or media links.
  assert.deepEqual(newBlocks.get('StickerPackLifecycle'), ['LISTED', 'DELISTED', 'DELETED'])
  assert.ok(comparableBlocks.delete('StickerPackLifecycle'))
  const lifecycleFields = new Set(['lifecycle StickerPackLifecycle @default(LISTED)', 'assetsDisabled Boolean @default(false)'])
  const stickerFields = comparableBlocks.get('StickerPack')!
  assert.equal(stickerFields.filter((field) => lifecycleFields.has(field)).length, 2)
  comparableBlocks.set('StickerPack', stickerFields.filter((field) => !lifecycleFields.has(field)))
  // Private collections: permit only its two additive metadata fields and exact enum.
  assert.deepEqual(newBlocks.get('ProfilePostGroupVisibility'), ['PUBLIC', 'PRIVATE'])
  assert.ok(comparableBlocks.delete('ProfilePostGroupVisibility'))
  const collectionFields = comparableBlocks.get('UserPostGroup')!
  const collectionAdditions = ['description String? @db.VarChar(240)', 'visibility ProfilePostGroupVisibility @default(PUBLIC)']
  for (const field of collectionAdditions) assert.equal(collectionFields.filter((candidate) => candidate === field).length, 1)
  comparableBlocks.set('UserPostGroup', collectionFields.filter((field) => !collectionAdditions.includes(field)))
  assert.equal(read('prisma/migrations/20261209080000_add_profile_post_group_metadata/migration.sql').trim(), [
    'ALTER TABLE `UserPostGroup`',
    '  ADD COLUMN `description` VARCHAR(240) NULL,',
    "  ADD COLUMN `visibility` ENUM('PUBLIC', 'PRIVATE') NOT NULL DEFAULT 'PUBLIC';",
  ].join('\n'))
  // Phase A accepts only the exact default-zero column paired with the
  // bounded INSTANT-only SQL. All historical schema remains under equality.
  const shunHeadroom = 'shunEscrowHeadroom Int @default(0)'
  const shunUserFields = comparableBlocks.get('User')!
  assert.deepEqual(shunUserFields.filter(field => /^shunEscrowHeadroom\b/.test(field)), [shunHeadroom])
  comparableBlocks.set('User', shunUserFields.filter(field => field !== shunHeadroom))
  assert.equal(read('prisma/migrations/20261210184000_add_shun_escrow_headroom_column/migration.sql').trim(), [
    'SET SESSION lock_wait_timeout = 5;',
    'ALTER TABLE `User` ADD COLUMN `shunEscrowHeadroom` INT NOT NULL DEFAULT 0, ALGORITHM=INSTANT;',
  ].join('\n'))
  // Fixed XP Stage A appends only one enum member; both existing ordinals must stay unchanged.
  const originalRewardKinds = currentMainBlocks.get('TopicActivityRewardKind')!
  assert.deepEqual(originalRewardKinds, ['POINTS', 'BADGE'])
  assert.deepEqual(comparableBlocks.get('TopicActivityRewardKind'), [...originalRewardKinds, 'EXPERIENCE'])
  const fixedXpSql = read('prisma/migrations/20261213150000_add_topic_fixed_experience_kind/migration.sql')
    .split(/\r?\n/).filter(line => !line.startsWith('--')).join('\n').trim()
  assert.equal(fixedXpSql, "ALTER TABLE `TopicActivityRewardGrant` MODIFY COLUMN `kind` ENUM('POINTS', 'BADGE', 'EXPERIENCE') NOT NULL;")
  comparableBlocks.set('TopicActivityRewardKind', originalRewardKinds)
  // Post video lifecycle adds only this independently owned media model and its CREATE TABLE.
  assert.deepEqual(comparableBlocks.get('WebPostVideoAsset'), [
    "id String @id @db.Char(36)",
    "ownerId String",
    "requestId String @db.Char(36)",
    "state String @db.VarChar(20)",
    "rawKey String @unique",
    "uploadId String? @db.VarChar(512)",
    "reservedBytes Int",
    "partBytes Int",
    "partCount Int",
    "trimStartMs Int?",
    "trimEndMs Int?",
    "coverTimeMs Int?",
    "expiresAt DateTime",
    "nextAttemptAt DateTime",
    "leaseToken String? @db.Char(36)",
    "leaseUntil DateTime?",
    "attempts Int @default(0)",
    "failureCode String? @db.VarChar(80)",
    "videoKey String?",
    "coverKey String?",
    "durationMs Int?",
    "width Int?",
    "height Int?",
    "frameRate Float?",
    "outputBytes Int?",
    "consumedByPostId String?",
    "createdAt DateTime @default(now())",
    "updatedAt DateTime @updatedAt",
    "@@unique([ownerId, requestId], map: \"WebPostVideo_owner_request_key\")",
    "@@index([ownerId, state], map: \"WebPostVideo_owner_state_idx\")",
    "@@index([state, nextAttemptAt, id], map: \"WebPostVideo_queue_idx\")",
    "@@index([state, leaseUntil, id], map: \"WebPostVideo_lease_idx\")",
    "@@index([state, expiresAt, id], map: \"WebPostVideo_expiry_idx\")",
    "@@index([consumedByPostId], map: \"WebPostVideo_post_idx\")",
  ])
  assert.ok(comparableBlocks.delete('WebPostVideoAsset'))
  const videoMigration = read('prisma/migrations/20261213200000_add_web_post_video_assets/migration.sql')
  assert.match(videoMigration, /CREATE TABLE `WebPostVideoAsset`/)
  assert.equal((videoMigration.match(/;/g) ?? []).length, 1)
  assert.doesNotMatch(videoMigration, /\b(?:ALTER|DROP|UPDATE|TRUNCATE|DELETE|RENAME)\b/i)
  const selectedCoverSql = read('prisma/migrations/20261225073000_web_post_video_selected_cover/migration.sql').replace(/\r\n/g, '\n')
  assert.equal(selectedCoverSql.trim(), '-- Preserve existing automatic covers and legacy upload clients.\nALTER TABLE `WebPostVideoAsset` ADD COLUMN `coverTimeMs` INTEGER NULL;')
  // V3 permits this exact new intent table and its inverse relation, not changes to existing columns.
  assert.deepEqual(comparableBlocks.get('WebPostVideoSubmission'), [
    'postId String @id', 'assetIds Json', 'topicNames Json', 'requiresReview Boolean',
    'state String @default("PROCESSING") @db.VarChar(20)', 'nextCheckAt DateTime @default(now())',
    'createdAt DateTime @default(now())', 'updatedAt DateTime @updatedAt',
    'Post Post @relation(fields: [postId], references: [id], onDelete: Cascade)',
    '@@index([state, nextCheckAt, postId], map: "WebPostVideoSubmission_due_idx")',
  ])
  assert.ok(comparableBlocks.delete('WebPostVideoSubmission'))
  const postFields = comparableBlocks.get('Post')!
  const inverse = 'WebVideoSubmission WebPostVideoSubmission?'
  assert.equal(postFields.filter(field => field === inverse).length, 1)
  comparableBlocks.set('Post', postFields.filter(field => field !== inverse))
  const submissionSql = read('prisma/migrations/20261213202500_web_video_submission_intent/migration.sql')
  const statements = submissionSql.split(';').map(part => part.trim()).filter(Boolean)
  assert.equal(statements.length, 2)
  assert.ok(statements[0].startsWith('CREATE TABLE `WebPostVideoSubmission` ('))
  assert.equal(statements[1], 'ALTER TABLE `WebPostVideoSubmission` ADD CONSTRAINT `WebPostVideoSubmission_postId_fkey` FOREIGN KEY (`postId`) REFERENCES `Post`(`id`) ON DELETE CASCADE ON UPDATE CASCADE')
  assert.doesNotMatch(statements[0], /\b(?:DROP|TRUNCATE|DELETE|RENAME)\b/i)
  // The distribution relation is inverse-only; keep all existing packet columns hashed.
  const packetFields = comparableBlocks.get('RedemptionPacket')!
  const packetInverses = ['distribution RedemptionPacketDistribution?', 'reusedCode RedemptionPacketCode?']
  for (const inverse of packetInverses) assert.equal(packetFields.filter(field => field === inverse).length, 1)
  comparableBlocks.set('RedemptionPacket', packetFields.filter(field => !packetInverses.includes(field)))
  assert.deepEqual(comparableBlocks.get('RedemptionPacketDistribution'), [
    'packetId String @id',
    'packet RedemptionPacket @relation(fields: [packetId], references: [id], onDelete: Cascade)',
    'amounts Json',
  ])
  assert.ok(comparableBlocks.delete('RedemptionPacketDistribution'))
  const packetDistributionSql = read('prisma/migrations/20261216160000_add_redemption_packet_distribution/migration.sql').replace(/\r\n/g, '\n')
  assert.equal(createHash('sha256').update(packetDistributionSql).digest('hex'), 'f5b664c6204c301c63fa7ad114a775eb4ed39a519b1ce182e09e0673ca0f39d8')
  assert.deepEqual(comparableBlocks.get('RedemptionPacketCode'), [
    'digest String @id @db.Char(64)',
    'packetId String @unique',
    'packet RedemptionPacket @relation(fields: [packetId], references: [id], onDelete: Restrict)',
  ])
  assert.ok(comparableBlocks.delete('RedemptionPacketCode'))
  const reusableCodeSql = read('prisma/migrations/20261216211600_add_reusable_redemption_packet_codes/migration.sql').replace(/\r\n/g, '\n')
  assert.equal(createHash('sha256').update(reusableCodeSql).digest('hex'), '0bb1644f355b2fdb066799eb988822aaf3ef0fe2c6091af96c401997009b2130')

  // Combined red packets add exactly two nullable receipt fields and their indexes.
  // Strip only these reviewed lines before checking the unchanged historical model.
  const additivePacketClaim = [
    'rewardGroupKey String? @db.VarChar(64)',
    'groupLucky Boolean?',
    '@@index([packetId, rewardGroupKey], map: "RedemptionPacketClaim_group_idx")',
    '@@index([packetId, groupLucky, slot], map: "RedemptionPacketClaim_lucky_idx")',
  ]
  const currentClaimFields = comparableBlocks.get('RedemptionPacketClaim')!
  for(const field of additivePacketClaim) assert.equal(currentClaimFields.filter(value=>value===field).length,1)
  comparableBlocks.set('RedemptionPacketClaim',currentClaimFields.filter(field=>!additivePacketClaim.includes(field)))
  const combinedPacketSql = read('prisma/migrations/20261217141400_add_redemption_packet_claim_group/migration.sql')
    .split(/\r?\n/).filter(line=>!line.startsWith('--')).join('\n').trim().replace(/\s+/g,' ')
  assert.equal(combinedPacketSql,'ALTER TABLE `RedemptionPacketClaim` ADD COLUMN `rewardGroupKey` VARCHAR(64) NULL, ADD COLUMN `groupLucky` BOOLEAN NULL, ADD INDEX `RedemptionPacketClaim_group_idx`(`packetId`, `rewardGroupKey`), ADD INDEX `RedemptionPacketClaim_lucky_idx`(`packetId`, `groupLucky`, `slot`);')
  // Only the four exact original password-packet tables and their exact SQL
  // are exempted from the historical schema comparison. Legacy tables stay guarded.
  for (const [name, digest] of [
    ['RedemptionPacket', 'd06d59607036879a124df837954ba02786967bb36d621ea76c7c53b6224e1b1d'],
    ['RedemptionPacketEligibleUser', '5ae27cb85031570f134e43445a8a34accb43a04ff62b44d6754f4bd0cb6d246b'],
    ['RedemptionPacketClaim', 'e6539964a86e5c43d4fa842d98a350efebe5a959824517baf3bcd5473c99716f'],
    ['RedemptionPacketFailure', '92d6e30ef22b33770f0a0ef46ac3547b22c335229367acda4f255c1ca4a53590'],
  ]) {
    assert.equal(createHash('sha256').update(JSON.stringify(comparableBlocks.get(name) ?? null)).digest('hex'), digest, name)
    assert.ok(comparableBlocks.delete(name), 'additive packet model registered: ' + name)
  }
  const packetSql = read('prisma/migrations/20261216003000_add_redemption_packets/migration.sql').replace(/\r\n/g, '\n')
  assert.equal(createHash('sha256').update(packetSql).digest('hex'), '51fc1edc72818ff2605b222b29ec8cf70ca3f321e8572b3220b871a54db95bce')
  // Only the exact additive badge collection models, inverse relations and SQL are allowed.
  for (const [name, digest] of [
    ['BadgeSerialEditionKind', '55614ef6b565666f1e4d9d930fab796146ef6230da5d1da155d8dd0c90463c06'],
    ['BadgeSerialAllocationMethod', 'c83070f4d4d1bafc3d430cfdf68d37b06f149138238f09bea9650ac3a86758e1'],
    ['BadgeSerialEdition', 'fe20d54cd5fb297a2981d8e81ead8914dabe2772cbcf059d0409966817205bb7'],
    ['BadgeSerialSlot', '8b4de7688b84c3b0881b906cf63245fc96d4946b7a255b5c43291e4132efcca7'],
  ]) {
    assert.equal(createHash('sha256').update(JSON.stringify(comparableBlocks.get(name) ?? null)).digest('hex'), digest, name)
    assert.ok(comparableBlocks.delete(name))
  }
  for (const [name, relation] of [['Badge', 'serialEdition BadgeSerialEdition?'], ['UserBadge', 'serialSlot BadgeSerialSlot?']]) {
    const fields = comparableBlocks.get(name)!
    assert.equal(fields.filter(field => field === relation).length, 1)
    comparableBlocks.set(name, fields.filter(field => field !== relation))
  }
  const serialSql = read('prisma/migrations/20261216031000_add_badge_serial_editions/migration.sql').replace(/\r\n/g, '\n')
  assert.equal(createHash('sha256').update(serialSql).digest('hex'), '823f82dc4c489da83da13c38eb1fb1923cb24e563a7f85ec22329cb0b52d5843')
  // Permit exactly the nullable GIF target and its lookup index; preserve the original model digest.
  const gifTargetFields = [
    'targetBadgeId String? @db.VarChar(191)',
    '@@index([targetBadgeId, uploaderId, createdAt, id], map: "BadgeGifAsset_target_uploader_created_id_idx")',
  ]
  const gifJobFields = comparableBlocks.get('BadgeGifAsset')!
  for (const field of gifTargetFields) assert.equal(gifJobFields.filter(value => value === field).length, 1)
  comparableBlocks.set('BadgeGifAsset', gifJobFields.filter(field => !gifTargetFields.includes(field)))
  const gifTargetSql = read('prisma/migrations/20261220175000_scope_badge_gif_uploads/migration.sql').replace(/\r\n/g, '\n')
  assert.equal(createHash('sha256').update(gifTargetSql).digest('hex'), 'fcf0a020c661d2b8dd5f5dbd6974e0211d449fb3d677838fa6173cd8bae5de6d')
  // The original-quality GIF job is two exact new blocks and one optional
  // relation. Reject any other change to Badge or the historical schema.
  for (const [name, digest] of [
    ['BadgeGifAsset', '126992d971dffaf88fc28025970aeaa9d983c61470379998ff76bea0e3f871e0'],
    ['BadgeGifAssetState', '8d3145fdada8c94cff3536d767786bec0c20930ea4cb7b90a81f3656bfa17c48'],
  ]) {
    assert.equal(createHash('sha256').update(JSON.stringify(comparableBlocks.get(name) ?? null)).digest('hex'), digest, name)
    assert.ok(comparableBlocks.delete(name))
  }
  const badgeGifFields = ['motionAssetId String? @unique @db.VarChar(36)',
    'MotionAsset BadgeGifAsset? @relation(fields: [motionAssetId], references: [id], onDelete: SetNull)']
  const badgeFields = comparableBlocks.get('Badge')!
  for (const field of badgeGifFields) assert.equal(badgeFields.filter(value => value === field).length, 1)
  comparableBlocks.set('Badge', badgeFields.filter(field => !badgeGifFields.includes(field)))
  const gifSql = read('prisma/migrations/20261219230000_add_badge_gif_asset_jobs/migration.sql').replace(/\r\n/g, '\n')
  assert.equal(createHash('sha256').update(gifSql).digest('hex'), 'b68dfd5e270f2d45d51d274402a623547fb0aeb69a091f79da4ef0866ea7abf0')
  // The separate Angel Gift CD release may add precisely the listed visual
  // fields. Every original field on both models (and every other model) still
  // passes the same ordered comparison.
  const angelCdFields = new Map([
    ['PharmacyCampaign', ['cdVisual Json?']],
    ['PharmacyDraw', ['badgeMotion Boolean @default(false)', 'badgeSerial String? @db.VarChar(64)', 'animationRarity String? @db.VarChar(8)', 'isHiddenBadge Boolean?']],
  ])
  for (const [name, reviewedFields] of angelCdFields) {
    const fields = comparableBlocks.get(name)!
    for (const field of reviewedFields) assert.equal(fields.filter((line) => line === field).length, 1, `exact CD display field: ${name}.${field}`)
    comparableBlocks.set(name, fields.filter((line) => !reviewedFields.includes(line)))
  }
  const angelCdMigration = read('prisma/migrations/20261221003000_angel_gift_cd_collection/migration.sql')
    .split(/\r?\n/).filter((line) => !line.trimStart().startsWith('--')).join(' ').trim().replace(/\s+/g, ' ')
  assert.equal(angelCdMigration, 'ALTER TABLE `PharmacyCampaign` ADD COLUMN `cdVisual` JSON NULL; ALTER TABLE `PharmacyDraw` ADD COLUMN `badgeMotion` BOOLEAN NOT NULL DEFAULT false, ADD COLUMN `badgeSerial` VARCHAR(64) NULL, ADD COLUMN `animationRarity` VARCHAR(8) NULL;')
  // Keep the hidden-receipt migration separate from the original CD migration.
  const angelHiddenReceiptMigration = read('prisma/migrations/20261221200000_angel_gift_hidden_badge_snapshot/migration.sql')
    .split(/\r?\n/).filter((line) => !line.trimStart().startsWith('--')).join(' ').trim()
  assert.equal(angelHiddenReceiptMigration, 'ALTER TABLE `PharmacyDraw` ADD COLUMN `isHiddenBadge` BOOLEAN NULL;')
  // CD music adds two strictly enumerated tables and two relation-only fields.
  // Keep exact DDL and all unrelated historical blocks protected.
  for (const [name, relation] of [['Badge', 'cdMusic BadgeCdMusic?'], ['MusicSong', 'cdBadgeBindings BadgeCdMusic[]']]) {
    const fields = comparableBlocks.get(name)!
    assert.equal(fields.filter(field => field === relation).length, 1)
    comparableBlocks.set(name, fields.filter(field => field !== relation))
  }
  assert.deepEqual(comparableBlocks.get('BadgeCdMusic'), [
    "clip BadgeCdClip?",
    "badgeId String @id",
    "songId String",
    "startMs Int @default(0)",
    "durationMs Int @default(60000)",
    "enabled Boolean @default(false)",
    "updatedAt DateTime @updatedAt",
    "badge Badge @relation(fields: [badgeId], references: [id], onDelete: Cascade)",
    "song MusicSong @relation(fields: [songId], references: [id], onDelete: Cascade)",
    "@@index([songId])",
  ], 'exact BadgeCdMusic schema')
  assert.ok(comparableBlocks.delete('BadgeCdMusic'))
  assert.deepEqual(comparableBlocks.get('BadgeCdClip'), [
    "badgeId String @id",
    "revision String @unique",
    "songId String",
    "sourceRevision String",
    "bindingUpdatedAt DateTime",
    "assetKey String",
    "assetEtag String",
    "size Int",
    "startMs Int",
    "durationMs Int",
    "excerptStartMs Int",
    "excerptEndMs Int",
    "expiresAt DateTime",
    "evidenceRef String @db.VarChar(250)",
    "approvedById String",
    "approvedAt DateTime",
    "binding BadgeCdMusic @relation(fields: [badgeId], references: [badgeId], onDelete: Cascade)",
  ], 'exact BadgeCdClip schema')
  assert.ok(comparableBlocks.delete('BadgeCdClip'))
  assert.equal(read("prisma/migrations/20261222121600_badge_cd_music_binding/migration.sql").replace(/\s+/g, ' ').trim(),
    "CREATE TABLE `BadgeCdMusic` ( `badgeId` VARCHAR(191) NOT NULL, `songId` VARCHAR(191) NOT NULL, `startMs` INTEGER NOT NULL DEFAULT 0, `durationMs` INTEGER NOT NULL DEFAULT 60000, `enabled` BOOLEAN NOT NULL DEFAULT false, `updatedAt` DATETIME(3) NOT NULL, INDEX `BadgeCdMusic_songId_idx`(`songId`), PRIMARY KEY (`badgeId`) ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; ALTER TABLE `BadgeCdMusic` ADD CONSTRAINT `BadgeCdMusic_badgeId_fkey` FOREIGN KEY (`badgeId`) REFERENCES `Badge`(`id`) ON DELETE CASCADE ON UPDATE CASCADE; ALTER TABLE `BadgeCdMusic` ADD CONSTRAINT `BadgeCdMusic_songId_fkey` FOREIGN KEY (`songId`) REFERENCES `MusicSong`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;")
  assert.equal(read("prisma/migrations/20261222122000_badge_cd_clip_authorization/migration.sql").replace(/\s+/g, ' ').trim(),
    "CREATE TABLE `BadgeCdClip` ( `badgeId` VARCHAR(191) NOT NULL, `revision` VARCHAR(191) NOT NULL, `songId` VARCHAR(191) NOT NULL, `sourceRevision` VARCHAR(191) NOT NULL, `bindingUpdatedAt` DATETIME(3) NOT NULL, `assetKey` VARCHAR(191) NOT NULL, `assetEtag` VARCHAR(191) NOT NULL, `size` INTEGER NOT NULL, `startMs` INTEGER NOT NULL, `durationMs` INTEGER NOT NULL, `excerptStartMs` INTEGER NOT NULL, `excerptEndMs` INTEGER NOT NULL, `expiresAt` DATETIME(3) NOT NULL, `evidenceRef` VARCHAR(250) NOT NULL, `approvedById` VARCHAR(191) NOT NULL, `approvedAt` DATETIME(3) NOT NULL, UNIQUE INDEX `BadgeCdClip_revision_key`(`revision`), PRIMARY KEY (`badgeId`) ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; ALTER TABLE `BadgeCdClip` ADD CONSTRAINT `BadgeCdClip_badgeId_fkey` FOREIGN KEY (`badgeId`) REFERENCES `BadgeCdMusic`(`badgeId`) ON DELETE CASCADE ON UPDATE CASCADE;")

  // Web multi-account is an additive release: exact two tables and exactly
  // one inverse relation on User. The strict full historical comparison remains.
  const webAccountUserFields=comparableBlocks.get('User')!
  assert.equal(webAccountUserFields.filter(field=>field==='webAccountSlots WebAccountSlot[]').length,1)
  comparableBlocks.set('User',webAccountUserFields.filter(field=>field!=='webAccountSlots WebAccountSlot[]'))
  assert.deepEqual(comparableBlocks.get('WebAccountContainer'),[
    'id String @id @default(cuid())','handleDigest String @unique @db.Char(64)',
    "/// This pointer is accepted only after matching the slot's containerId.",
    'activeSlotId String?','generation Int @default(1)','createdAt DateTime @default(now())',
    'updatedAt DateTime @updatedAt','expiresAt DateTime','revokedAt DateTime?',
    'slots WebAccountSlot[]','@@index([expiresAt])',
  ])
  assert.deepEqual(comparableBlocks.get('WebAccountSlot'),[
    'id String @id @default(cuid())','containerId String','userId String',
    '/// Original successful authentication time; a renewal must not advance it.',
    'authenticatedAt DateTime','expiresAt DateTime','lastUsedAt DateTime','createdAt DateTime @default(now())',
    'revokedAt DateTime?','container WebAccountContainer @relation(fields: [containerId], references: [id], onDelete: Cascade)',
    'user User @relation(fields: [userId], references: [id], onDelete: Cascade)',
    '@@unique([containerId, userId])','@@index([userId])','@@index([expiresAt])',
  ])
  assert.ok(comparableBlocks.delete('WebAccountContainer'));assert.ok(comparableBlocks.delete('WebAccountSlot'))
  assert.equal(execFileSync('git',['hash-object','prisma/migrations/20261221070000_web_account_container/migration.sql'],gitOptions).trim(),'bdd7f1588c8f591a59aee6b09771e696c606e03d','exact reviewed additive Web account DDL')
  assert.deepEqual(comparableBlocks.get('GuessSongPlaybackPreparation'), [
    'sessionQuestionId String @id', 'requestKey String', 'audioVariantId String', 'expectedPlayCount Int',
    'expiresAt DateTime', 'mediaFirstByteAt DateTime?', 'stallObservedAt DateTime?', 'stallCreditedAt DateTime?',
    'GuessSongSessionQuestion GuessSongSessionQuestion @relation(fields: [sessionQuestionId], references: [id], onDelete: Cascade)',
    '@@index([expiresAt])',
  ])
  assert.ok(comparableBlocks.delete('GuessSongPlaybackPreparation'))
  const questionFields = comparableBlocks.get('GuessSongSessionQuestion')!
  const preparationInverse = 'GuessSongPlaybackPreparation GuessSongPlaybackPreparation?'
  assert.equal(questionFields.filter(field => field === preparationInverse).length, 1)
  comparableBlocks.set('GuessSongSessionQuestion', questionFields.filter(field => field !== preparationInverse))
  for (const [path, digest] of [
    ['prisma/migrations/20261216125500_add_guess_song_playback_preparation/migration.sql', 'e18a6eba9cf9320cae4df77d874e8f11fb648a4f4d411d317474e9b079191576'],
    ['prisma/migrations/20261216193600_add_guess_song_buffer_receipt/migration.sql', '25b63f4fac1b9c83e9f9e49014fe27cf365da3a6bb0e4f7543d6a0d6a4685e8b'],
  ]) assert.equal(createHash('sha256').update(read(path).replace(/\r\n/g, '\n')).digest('hex'), digest, path)
  // Private rejected-post recovery metadata only; permanent deletion remains
  // fail-closed. Authorize exactly the two models and their Post inverse.
  const recoveryFields=comparableBlocks.get('Post')!
  const recoveryInverse='RejectionRetention PostRejectionRetention?'
  assert.equal(recoveryFields.filter(field=>field===recoveryInverse).length,1)
  comparableBlocks.set('Post',recoveryFields.filter(field=>field!==recoveryInverse))
  assert.deepEqual(comparableBlocks.get('PostRejectionRetention'),[
    'postId String @id','rejectedAt DateTime','recoverableUntil DateTime','nextEligibleAt DateTime?',
    'editLeaseUntil DateTime?','noticeCommittedAt DateTime?',
    'Post Post @relation(fields: [postId], references: [id], onDelete: Cascade)',
    'RecoveryDraft PostRejectedRecoveryDraft?','@@index([nextEligibleAt, postId], map: "PostRejectionRetention_due_idx")',
  ])
  assert.deepEqual(comparableBlocks.get('PostRejectedRecoveryDraft'),[
    'postId String @id','rejectedAt DateTime','noticeCommittedAt DateTime','postUpdatedAt DateTime',
    'titleOverride String? @db.VarChar(120)','contentOverride String? @db.LongText','snapshot Json?','version Int','savedAt DateTime',
    'Retention PostRejectionRetention @relation(fields: [postId], references: [postId], onDelete: Cascade)',
  ])
  assert.ok(comparableBlocks.delete('PostRejectionRetention'))
  assert.ok(comparableBlocks.delete('PostRejectedRecoveryDraft'))
  for(const [path,digest] of [
    ['prisma/migrations/20261216205900_add_post_rejection_retention/migration.sql','13ad61103e7095d400ede1c1dc3bedaa10cd55baf03711b6c4a4446f35f09f57'],
    ['prisma/migrations/20261217115500_add_post_rejected_recovery_draft/migration.sql','29cd7be8f409fcf9b88c941f47830d6409ffee8d97fb4b3763890061d1cea905'],
    ['prisma/migrations/20261217150000_add_rejected_post_full_recovery_snapshot/migration.sql','6afac10a831fe3835d15f5065599d3c99d46a77b107e0f8429717635526a2d0f'],
  ])assert.equal(createHash('sha256').update(read(path).replace(/\r\n/g,'\n')).digest('hex'),digest,path)
  // Durable daily-event release: exactly one new table and one inverse
  // relation. Preserve the frozen comparison for every other schema block.
  const dailyBadgeFields = comparableBlocks.get('User')!
  const dailyBadgeInverse = 'DailyActionBadgeEvents DailyActionBadgeEvent[]'
  assert.equal(dailyBadgeFields.filter(field=>field===dailyBadgeInverse).length,1)
  comparableBlocks.set('User',dailyBadgeFields.filter(field=>field!==dailyBadgeInverse))
  assert.deepEqual(comparableBlocks.get('DailyActionBadgeEvent'),[
    'id String @id @default(cuid())', 'kind String @db.VarChar(24)', 'sourceId String',
    'userId String', 'dateKey String @db.VarChar(10)', 'status String @default("PENDING") @db.VarChar(24)',
    'attempts Int @default(0)', 'availableAt DateTime @default(now())', 'lockedAt DateTime?',
    'lockToken String? @db.VarChar(64)', 'lastErrorCode String? @db.VarChar(64)',
    'createdAt DateTime @default(now())', 'completedAt DateTime?',
    'User User @relation(fields: [userId], references: [id], onDelete: Cascade)',
    '@@unique([kind, sourceId])', '@@index([status, availableAt, lockedAt], map: "DailyActionBadgeEvent_retry_idx")',
    '@@index([userId])',
  ], 'exact durable daily-event schema')
  assert.ok(comparableBlocks.delete('DailyActionBadgeEvent'))
  assert.equal(createHash('sha256').update(read('prisma/migrations/20261226100000_daily_action_badge_event/migration.sql').replace(/\r\n/g,'\n')).digest('hex'),
    '122d9ff36bba47a7839cd8adb19b996ccb773f8a034e02cb4dd0f51f6c029b24','exact reviewed daily-event additive DDL')
  // Observation-only inventory, no delete authority or changes to older models.
  assert.deepEqual(comparableBlocks.get('MediaObjectInventory'),[
    'id String @id @db.Char(64)','familyId String @db.Char(36)','backend String @db.VarChar(16)',
    'bucket String @db.VarChar(191)','region String @db.VarChar(64)','objectKey String @db.Text',
    'sha256 String @db.Char(64)','bytes Int','contentType String @db.VarChar(128)',
    'producer String @db.VarChar(32)','role String @db.VarChar(24)','observedAt DateTime @default(now())',
    '@@unique([familyId, role])','@@index([producer, observedAt])',
  ])
  assert.ok(comparableBlocks.delete('MediaObjectInventory'))
  assert.equal(createHash('sha256').update(read('prisma/migrations/20261226130000_media_object_inventory/migration.sql').replace(/\r\n/g,'\n')).digest('hex'),
    '26264ce4201d2af74177ccfd4a1e786803aed8b499329c827b69efbc65d23075','exact observation-only additive DDL')
  // Separate reviewed Post queue outbox. No existing model or relation changes.
  assert.deepEqual(comparableBlocks.get('PostReviewQueueEvent'),[
    'id BigInt @id @default(autoincrement())','eventKey String @unique @db.VarChar(64)','postId String?',
    'kind String @db.VarChar(16)','createdAt DateTime @default(now())','processedAt DateTime?',
    'checkpoint String? @db.VarChar(191)','state Json?',
    '@@index([processedAt, id], map: "PostReviewQueueEvent_pending_idx")','@@index([postId, id], map: "PostReviewQueueEvent_post_idx")',
  ], 'exact reviewed durable Post queue schema')
  assert.ok(comparableBlocks.delete('PostReviewQueueEvent'))
  assert.equal(createHash('sha256').update(read('prisma/migrations/20261227030000_post_review_queue_event/migration.sql').replace(/\r\n/g,'\n')).digest('hex'),
    'dc6fadc53cbc1cf7a1b99603968ad3c9a4bd423a17c78391beb3497b4e5105e4','exact reviewed Post queue additive DDL')
  // Exact additive reminder configuration, owner exposures and order attribution.
  // Only relationship-only inverses are removed from old model comparisons.
  for (const [name, relations] of [
    ['User', ['materialReminderExposures MaterialReminderExposure[]']],
    ['MaterialRedemption', ['reminder MaterialRedemptionReminder?', 'reminderExposures MaterialReminderExposure[]']],
    ['MaterialRedemptionOrder', ['popupAttribution MaterialReminderAttribution?']],
  ] as const) {
    const fields = comparableBlocks.get(name)!
    for (const relation of relations) assert.equal(fields.filter(field => field === relation).length, 1)
    comparableBlocks.set(name, fields.filter(field => !relations.some(relation => relation === field)))
  }
  assert.deepEqual(comparableBlocks.get('MaterialRedemptionReminder'), [
    "materialId String @id",
    "enabled Boolean @default(true)",
    "imageUrl String? @db.Text",
    "title String? @db.VarChar(100)",
    "description String? @db.VarChar(500)",
    "startOffsetMinutes Int?",
    "endOffsetMinutes Int?",
    "stoppedForDate String? @db.Char(10)",
    "createdAt DateTime @default(now())",
    "updatedAt DateTime @updatedAt",
    "material MaterialRedemption @relation(fields: [materialId], references: [id], onDelete: Cascade)",
    "@@index([enabled, materialId])",
  ])
  assert.ok(comparableBlocks.delete('MaterialRedemptionReminder'))
  assert.deepEqual(comparableBlocks.get('MaterialReminderExposure'), [
    "id String @id @default(cuid())",
    "userId String",
    "materialId String",
    "activityKey String @db.VarChar(191)",
    "redemptionDate String @db.Char(10)",
    "claimNonce String @db.VarChar(64)",
    "claimedAt DateTime @default(now())",
    "exchangeEndAt DateTime",
    "shownAt DateTime?",
    "clickedAt DateTime?",
    "dismissedAt DateTime?",
    "user User @relation(fields: [userId], references: [id], onDelete: Cascade)",
    "material MaterialRedemption @relation(fields: [materialId], references: [id], onDelete: Cascade)",
    "attribution MaterialReminderAttribution?",
    "@@unique([userId, materialId, activityKey, redemptionDate], map: \"MaterialReminderExposure_owner_scope_key\")",
    "@@index([userId, claimNonce], map: \"MaterialReminderExposure_owner_nonce_idx\")",
    "@@index([materialId, activityKey, redemptionDate], map: \"MaterialReminderExposure_material_day_idx\")",
  ])
  assert.ok(comparableBlocks.delete('MaterialReminderExposure'))
  assert.deepEqual(comparableBlocks.get('MaterialReminderAttribution'), [
    "orderId String @id",
    "exposureId String @unique",
    "createdAt DateTime @default(now())",
    "order MaterialRedemptionOrder @relation(fields: [orderId], references: [id], onDelete: Cascade)",
    "exposure MaterialReminderExposure @relation(fields: [exposureId], references: [id], onDelete: Cascade)",
  ])
  assert.ok(comparableBlocks.delete('MaterialReminderAttribution'))
  assert.equal(execFileSync('git', ['hash-object', 'prisma/migrations/20261227061000_material_redemption_popup_v1/migration.sql'], gitOptions).trim(), '6bbb6883b253a30f4c4bbaf3070fb00237ec3e8f', 'exact reviewed additive reminder DDL')
  assert.deepEqual(newBlocks.get('ProfileCheckInMessageWindow'), ['ALL','THREE_DAYS','ONLY_ME'])
  assert.ok(comparableBlocks.delete('ProfileCheckInMessageWindow'))
  const checkinWindowColumn = 'profileCheckInMessageWindow ProfileCheckInMessageWindow @default(ALL)'
  const checkinPrivacyFields = comparableBlocks.get('UserPrivacySetting')!
  assert.equal(checkinPrivacyFields.filter(field=>field===checkinWindowColumn).length,1)
  comparableBlocks.set('UserPrivacySetting',checkinPrivacyFields.filter(field=>field!==checkinWindowColumn))
  const checkinWindowSql = read('prisma/migrations/20261227070000_profile_checkin_message_window/migration.sql').replace(/\r\n/g,'\n').trim()
  assert.equal(checkinWindowSql, "-- Existing profiles retain their original visibility; the legacy\n-- showCheckInMessages and record preference remain authoritative gates.\nALTER TABLE `UserPrivacySetting`\n  ADD COLUMN `profileCheckInMessageWindow` ENUM('ALL','THREE_DAYS','ONLY_ME') NOT NULL DEFAULT 'ALL';")
  // Exact additive immutable avatar-frame series ownership, no prior model drift.
  for (const [name, added] of [
    ['User', ['AvatarFrameSeriesChoices AvatarFrameSeriesChoice[]']],

  ] as const) {
    const fields=comparableBlocks.get(name)!
    for (const value of added) assert.equal(fields.filter(field=>field===value).length,1)
    comparableBlocks.set(name,fields.filter(field=>!added.some(value=>value===field)))
  }
  assert.deepEqual(comparableBlocks.get('AvatarFrameSeries'), [
    'id String @id @default(cuid())','name String @db.VarChar(80)','version Int @default(1)',
    'createdAt DateTime @default(now())','updatedAt DateTime @updatedAt',
    'Frames AvatarFrame[]','Choices AvatarFrameSeriesChoice[]',
  ])
  assert.ok(comparableBlocks.delete('AvatarFrameSeries'))
  assert.deepEqual(comparableBlocks.get('AvatarFrameSeriesChoice'), [
    'userId String','seriesId String','avatarFrameId String','chosenAt DateTime @default(now())',
    'User User @relation(fields: [userId], references: [id], onDelete: Cascade)',
    'Series AvatarFrameSeries @relation(fields: [seriesId], references: [id], onDelete: Restrict)',
    'Frame AvatarFrame @relation(fields: [avatarFrameId], references: [id], onDelete: Restrict)',
    '@@id([userId, seriesId])','@@index([seriesId])','@@index([avatarFrameId])',
  ])
  assert.ok(comparableBlocks.delete('AvatarFrameSeriesChoice'))
  assert.equal(execFileSync('git', ['hash-object','prisma/migrations/20261227090000_avatar_frame_exclusive_series/migration.sql'], gitOptions).trim(), '1254c90e5b8af0742a20547d91ab8cb76620e907', 'exact reviewed additive avatar-frame series DDL')
  // Private suggestion subtype additive schema; only exact inverse relations on older models.
  for(const [name,relations] of [
    ['Activity',['TopicSuggestionProgram TopicSuggestionProgram?']],
    ['User',['TopicSuggestionSubmissions TopicSuggestionSubmission[]','TopicSuggestionImages TopicSuggestionImage[]']],
  ] as const){
    const fields=comparableBlocks.get(name)!
    for(const relation of relations)assert.equal(fields.filter(field=>field===relation).length,1)
    comparableBlocks.set(name,fields.filter(field=>!relations.some(relation=>relation===field)))
  }
  assert.deepEqual(comparableBlocks.get('TopicSuggestionProgram'),[
    'activityId String @id','enabled Boolean @default(false)','createdAt DateTime @default(now())','updatedAt DateTime @updatedAt',
    'Activity Activity @relation(fields: [activityId], references: [id], onDelete: Restrict)',
    'Sections TopicSuggestionSection[]','Submissions TopicSuggestionSubmission[]','Images TopicSuggestionImage[]',
  ])
  assert.ok(comparableBlocks.delete('TopicSuggestionProgram'))
  assert.deepEqual(comparableBlocks.get('TopicSuggestionSection'),[
    'id String @id @default(cuid())','activityId String','name String @db.VarChar(100)','description String @db.VarChar(500)',
    'enabled Boolean @default(true)','rewardPoints Int @default(0)','badgeId String?','version Int @default(1)','sortOrder Int @default(0)',
    'createdAt DateTime @default(now())','updatedAt DateTime @updatedAt',
    'Program TopicSuggestionProgram @relation(fields: [activityId], references: [activityId], onDelete: Restrict)',
    'Submissions TopicSuggestionSubmission[]','@@index([activityId, enabled, sortOrder])',
  ])
  assert.ok(comparableBlocks.delete('TopicSuggestionSection'))
  assert.deepEqual(comparableBlocks.get('TopicSuggestionSubmission'),[
    'id String @id @default(cuid())','activityId String','sectionId String','userId String','requestKey String @db.VarChar(64)',
    'payloadHash String @db.Char(64)','body String @db.Text','sectionName String @db.VarChar(100)','ruleVersion Int','rewardPoints Int','badgeId String?',
    'status TopicActivitySubmissionStatus @default(PENDING)','submittedAt DateTime @default(now())','reviewedAt DateTime?',
    'reviewedById String?','rejectReason String? @db.VarChar(500)','rewardedAt DateTime?','badgeRecordId String?',
    'Program TopicSuggestionProgram @relation(fields: [activityId], references: [activityId], onDelete: Restrict)',
    'Section TopicSuggestionSection @relation(fields: [sectionId], references: [id], onDelete: Restrict)',
    'User User @relation(fields: [userId], references: [id], onDelete: Cascade)','Images TopicSuggestionImage[]',
    '@@unique([userId, activityId, requestKey], map: "TopicSuggestionSubmission_owner_retry_key")','@@index([activityId, status, submittedAt])','@@index([sectionId])',
  ])
  assert.ok(comparableBlocks.delete('TopicSuggestionSubmission'))
  assert.deepEqual(comparableBlocks.get('TopicSuggestionImage'),[
    'id String @id @default(cuid())','activityId String','uploadedByUserId String','submissionId String?',
    'storageKey String @unique @db.VarChar(191)','mimeType String @db.VarChar(64)','size Int','createdAt DateTime @default(now())',
    'Program TopicSuggestionProgram @relation(fields: [activityId], references: [activityId], onDelete: Restrict)',
    'Uploader User @relation(fields: [uploadedByUserId], references: [id], onDelete: Cascade)',
    'Submission TopicSuggestionSubmission? @relation(fields: [submissionId], references: [id], onDelete: Cascade)',
    '@@index([uploadedByUserId, activityId, submissionId], map: "TopicSuggestionImage_owner_scope_idx")','@@index([submissionId])',
  ])
  assert.ok(comparableBlocks.delete('TopicSuggestionImage'))
  assert.equal(execFileSync('git',['hash-object','prisma/migrations/20261227100000_topic_suggestion_v1/migration.sql'],gitOptions).trim(),'572fd8372c14b981c6de166aa30dbb73254f4f2e','exact reviewed suggestion additive migration')
  // Angel Gift ranking: exact additive order capture and isolated projection tables.
  const rankingAdditions = new Map<string, string[]>([
    ['User', ['PharmacyRankingDrawBatches PharmacyRankingDrawBatch[]','PharmacyRankingUserPeriods PharmacyRankingUserPeriod[]','PharmacyRankingSettlements PharmacyRankingSettlement[]']],
    ['PharmacyCampaign', ['PharmacyRankingDrawBatch PharmacyRankingDrawBatch[]','PharmacyRankingPeriod PharmacyRankingPeriod?']],
    ['PharmacyDraw', ['rankingOrdinal Int?','rankingNamespace String @default("ACTIVE") @db.VarChar(64)','voidedAt DateTime?','voidReason String? @db.VarChar(64)','@@unique([userId, campaignId, rankingOrdinal, rankingNamespace], map: "PharmacyDraw_ranking_active_namespace_key")']],
    ['PharmacyRecycleLog', ['voidedAt DateTime?','voidReason String? @db.VarChar(64)']],
  ])
  for (const [model,fields] of rankingAdditions) {
    const actual=comparableBlocks.get(model)!
    for (const field of fields) assert.equal(actual.filter(value=>value===field).length,1)
    comparableBlocks.set(model,actual.filter(field=>!fields.includes(field)))
  }
  assert.deepEqual(comparableBlocks.get('PharmacyRankingDrawBatch'), [
    'id String @id @default(cuid())','campaignId String','userId String','firstOrdinal Int','rankingNamespace String @default("ACTIVE") @db.VarChar(64)','voidedAt DateTime?','voidReason String? @db.VarChar(64)','drawCount Int','drawIds Json',
    'createdAt DateTime @default(now())','processedAt DateTime?',
    'Campaign PharmacyCampaign @relation(fields: [campaignId], references: [id], onDelete: Restrict)',
    'User User @relation(fields: [userId], references: [id], onDelete: Cascade)',
    '@@unique([userId, campaignId, firstOrdinal, rankingNamespace], map: "PharmacyRankingDrawBatch_namespace_key")',
    '@@index([processedAt, createdAt], map: "PharmacyRankingDrawBatch_pending_idx")','@@index([campaignId])',
  ])
  assert.ok(comparableBlocks.delete('PharmacyRankingDrawBatch'))
  assert.deepEqual(comparableBlocks.get('PharmacyRankingPeriod'), [
    'campaignId String @id','title String @db.VarChar(191)','coverUrl String? @db.Text','startsAt DateTime?','endsAt DateTime?',
    'targetEvidence String @db.VarChar(32)','targets Json','ruleVersion Int','pointBands Json','backfillComplete Boolean @default(false)',
    'sealedAt DateTime?','createdAt DateTime @default(now())',
    'Campaign PharmacyCampaign @relation(fields: [campaignId], references: [id], onDelete: Restrict)',
    'Participants PharmacyRankingUserPeriod[]','Settlements PharmacyRankingSettlement[]','@@index([sealedAt, endsAt])',
  ])
  assert.ok(comparableBlocks.delete('PharmacyRankingPeriod'))
  assert.deepEqual(comparableBlocks.get('PharmacyRankingUserPeriod'), [
    'campaignId String','userId String','state Json','evidence String @db.VarChar(32)','actualDraws Int','cost BigInt','collected Int',
    'completionOrdinal Int?','completedAt DateTime?','firstDrawAt DateTime?','lastDrawAt DateTime?','fortuneScore Int?','blackScore Int?','updatedAt DateTime @updatedAt',
    'Period PharmacyRankingPeriod @relation(fields: [campaignId], references: [campaignId], onDelete: Restrict)',
    'User User @relation(fields: [userId], references: [id], onDelete: Cascade)',
    '@@id([campaignId, userId])','@@index([campaignId, fortuneScore, completedAt, userId], map: "PharmacyRankUser_fortune_idx")',
    '@@index([campaignId, blackScore, userId], map: "PharmacyRankUser_black_idx")','@@index([userId, campaignId], map: "PharmacyRankUser_owner_idx")',
  ])
  assert.ok(comparableBlocks.delete('PharmacyRankingUserPeriod'))
  assert.deepEqual(comparableBlocks.get('PharmacyRankingSettlement'), [
    'campaignId String','kind String @db.VarChar(16)','userId String','score Int','rank Int','points Int','collected Int','complete Boolean',
    'achievedAt DateTime','settledAt DateTime','ruleVersion Int',
    'Period PharmacyRankingPeriod @relation(fields: [campaignId], references: [campaignId], onDelete: Restrict)',
    'User User @relation(fields: [userId], references: [id], onDelete: Cascade)',
    '@@id([campaignId, kind, userId])','@@index([campaignId, kind, rank, achievedAt, userId], map: "PharmacyRankSettlement_board_idx")',
    '@@index([kind, userId, campaignId], map: "PharmacyRankSettlement_total_idx")',
  ])
  assert.ok(comparableBlocks.delete('PharmacyRankingSettlement'))
  assert.deepEqual(comparableBlocks.get('PharmacyRankingPointPolicy'), [
    'version Int @id','pointBands Json','effectiveAt DateTime','createdAt DateTime @default(now())','createdById String','@@index([effectiveAt, version])',
  ])
  assert.ok(comparableBlocks.delete('PharmacyRankingPointPolicy'))
  for(const [path,hash] of [
    ['prisma/migrations/20261228010000_pharmacy_ranking_draw_order/migration.sql','895125c6d5cbcc024cda7e6c545b7853d2f9bfb5ba103bbbb7ac76c0b50a8a7b'],
    ['prisma/migrations/20261228013000_pharmacy_ranking_projection/migration.sql','3ae6601aeaa9814da35588c6504db3f659f115a4cc8c52277d966162fe99555a'],
    ['prisma/migrations/20261228023000_pharmacy_ranking_settlement/migration.sql','ab1baa77a89b06c629810d13e2254fba255cfca494196689a9ea72b599813c44'],
  ]) assert.equal(createHash('sha256').update(read(path).replace(/\r\n/g,'\n')).digest('hex'),hash,'exact reviewed ranking DDL')
  // Chameleon adds only the audited snapshot columns, index and two independent tables.
  // Strip only these exact fields before comparing the existing voice block hash.
  const chameleonFields=['chameleonEffectId String? @db.VarChar(40)','chameleonEffectVersion Int?',
    'chameleonEffectName String? @db.VarChar(24)','chameleonSourceMs Int?','@@index([chameleonEffectId, attachedAt])']
  const chameleonResource=comparableBlocks.get('VoiceCommentResource')!
  for(const field of chameleonFields)assert.equal(chameleonResource.filter(value=>value===field).length,1)
  comparableBlocks.set('VoiceCommentResource',chameleonResource.filter(value=>!chameleonFields.includes(value)))
  assert.deepEqual(comparableBlocks.get('ChameleonVoiceConfig'),[
    'id String @id','version Int @default(1)','policy Json','updatedById String?',
    'createdAt DateTime @default(now())','updatedAt DateTime @updatedAt',
  ])
  assert.ok(comparableBlocks.delete('ChameleonVoiceConfig'))
  assert.deepEqual(comparableBlocks.get('ChameleonVoiceProcessingEvent'),[
    'id String @id @default(cuid())','ownerId String','requestKey String @db.VarChar(100)',
    'effectId String @db.VarChar(40)','effectVersion Int','succeeded Boolean','processingMs Int',
    'createdAt DateTime @default(now())','@@unique([ownerId, requestKey])','@@index([createdAt, effectId])',
  ])
  assert.ok(comparableBlocks.delete('ChameleonVoiceProcessingEvent'))
  assert.equal(createHash('sha256').update(read('prisma/migrations/20261228193000_voice_chameleon/migration.sql').replace(/\r\n/g,'\n')).digest('hex'),'9873dc5de4b552b0599db37e1508a132fe63c3fbc0881acd83583814f695ae2e','exact reviewed additive Chameleon DDL')

  // Exactly reviewed voice-only additive schema; existing User and Reply add inverse relations only.
  for (const [model,addition] of [['User','VoicePermissionState VoicePermissionState?'],['User','VoiceActivityCheckpoints VoiceActivityCheckpoint[]'],['User','VoiceActivityExemptionApplications VoiceActivityExemptionApplication[]'],['Reply','VoiceCommentResource VoiceCommentResource?']] as const) {
    const fields=comparableBlocks.get(model)!
    assert.equal(fields.filter(field=>field===addition).length,1)
    comparableBlocks.set(model,fields.filter(field=>field!==addition))
  }
  for (const [model,expected] of [
    ['VoiceCommentConfig','74d8b6394d25f6a76a2a6a4431b881018ed1040d3a6c0fa8cb2eab3815bbc4b2'],
    ['VoicePermissionState','e802dcabac68b2bc2c39d3623b386cb2e3e062b2a444d25ac693bcf8e829b69e'],
    ['VoiceCommentResource','f60443ae93afe9007badb3806d679365c6a0b4f4ec9d6168f8604c84fe60b182'],
    ['VoiceUploadAttempt','1de838425f90f5f939e5022542f0587cdc0f0ab4bb8bc3b5eb3a085144af34a9'],
    ['VoiceReportCase','be3f4c31a4f13139c636021f864994b0e2af61d7b79d35dcf7fb39dbe4d49321'],
    ['VoiceReport','0975a12b78b0251718886a9bea8b6b84c9ad3f2e66a558bd56d245c920374826'],
    ['VoiceRestrictionEvent','7d34f764cf9fd14b05ad0ddc47cc04c21644586d47bfa25920bee8a8662d7899'],
    ['VoiceActivityExemption','f62a2900a47a2dad20fa13f7818fe4d47095d6000e1ed6f7f7a19a8356fb284b'],
    ['VoiceActivityCheckpoint','cf682ff3906cf8f5e734d75e54c1541b4a6fd6c8231bec658ee2fb5c0021ac05'],
    ['VoiceActivityExemptionApplication','72653a15c0eda836175912990dc1952105c32e9d15c3301ecf18f3cea2bbcb6d'],
    ['VoiceNoticeOutbox','d307c583b4802fef2e078a3671440de7d2466ceb894dd36fbd7cef1f8184d678'],
    ['VoicePlaybackEvent','da328d6579dd15331ceed6319943ce10f5b18a3f442471c51b156895568d81a4'],
    ['VoiceTranscriptionAttempt','6666a04d34c74e87958813bb750c6ea38d5e4923feecc84d5c8c9aca5b107685'],
  ]) {
    assert.equal(createHash('sha256').update(JSON.stringify(comparableBlocks.get(model))).digest('hex'),expected,'exact reviewed voice schema block '+model)
    assert.ok(comparableBlocks.delete(model))
  }
  assert.equal(createHash('sha256').update(read('prisma/migrations/20261228041000_voice_comment_foundation/migration.sql').replace(/\r\n/g,'\n')).digest('hex'),'cf8dafe7ff94670ccf21ca9f0f1dd3a4c1ca2462555e932e548355c1aaad8905','exact reviewed additive voice DDL')
  assert.equal(createHash('sha256').update(read('prisma/migrations/20261228044000_voice_comment_upload_leases/migration.sql').replace(/\r\n/g,'\n')).digest('hex'),'7168beb20d4b8e9871f7fae8543e8af5ff8bf52ce77eb60505594a20c28b216e','exact reviewed additive voice upload lease DDL')
  assert.equal(createHash('sha256').update(read('prisma/migrations/20261228062000_voice_activity_checkpoints/migration.sql').replace(/\r\n/g,'\n')).digest('hex'),'8c639c7b846be24d4165c6331d21aa9292ca7e8087b1ed28b311c983f8766dab','exact reviewed voice-only checkpoint DDL')
  // Exactly reviewed optional lunar birthday columns and index; no existing field may change.
  for (const addition of ['lunarBirthMonth Int?', 'lunarBirthDay Int?', 'lunarBirthIsLeap Boolean?', '@@index([lunarBirthMonth, lunarBirthDay, lunarBirthIsLeap])']) {
    const fields = comparableBlocks.get('User')!
    assert.equal(fields.filter(field => field === addition).length, 1)
    comparableBlocks.set('User', fields.filter(field => field !== addition))
  }
  assert.equal(createHash('sha256').update(read('prisma/migrations/20261231143000_optional_lunar_birthday/migration.sql').replace(/\r\n/g,'\n')).digest('hex'),'06e95190fac6e72610b8107899f9d5f0ef95014990c8f20a78f889b3828ea9bc','exact reviewed additive lunar birthday DDL')
  // Exact reviewed registration attempt extension; revert only these approved changes for the historical schema comparison.
  const reregistrationField = 'allowReregistration Boolean @default(false)'
  const activityFields = comparableBlocks.get('Activity')!
  assert.equal(activityFields.filter(field => field === reregistrationField).length, 1)
  comparableBlocks.set('Activity', activityFields.filter(field => field !== reregistrationField))
  const attemptField = 'registrationAttempt Int @default(1)'
  const attemptUnique = '@@unique([activityId, userId, registrationAttempt], map: "ActivityRegistration_activityId_userId_attempt_key")'
  const previousUnique = '@@unique([activityId, userId])'
  const registrations = comparableBlocks.get('ActivityRegistration')!
  assert.equal(registrations.filter(field => field === attemptField).length, 1)
  assert.equal(registrations.filter(field => field === attemptUnique).length, 1)
  assert.ok(!registrations.includes(previousUnique))
  comparableBlocks.set('ActivityRegistration', registrations.filter(field => field !== attemptField).map(field => field === attemptUnique ? previousUnique : field))
  assert.equal(createHash('sha256').update(read('prisma/migrations/20270101090000_activity_reregistration/migration.sql').replace(/\r\n/g,'\n')).digest('hex'),'2ee28180d2a80900dd0e82ba17abe30bd8fc8689efec74a559a2fc9aefac52c0','exact reviewed activity re-registration DDL')
  assert.deepEqual([...comparableBlocks], [...currentMainBlocks], 'all unapproved schema content remains unchanged')
  const pushMigration = read('prisma/migrations/20261126040000_add_mobile_push_tokens/migration.sql')
  assert.match(pushMigration, /CREATE TABLE `MobilePushToken`/)
  assert.match(pushMigration, /CREATE TABLE `MobilePushDelivery`/)
  assert.doesNotMatch(pushMigration, /\b(?:DROP|RENAME|TRUNCATE|DELETE\s+FROM)\b/i)
  for (const name of concertSchemaBlocks) assert.ok(newBlocks.has(name), `concert schema block retained: ${name}`)
  for (const name of v2Models) assert.ok(newBlocks.has(name), `required V2 table retained: ${name}`)
  const additive = read('prisma/migrations/20261013100000_add_topic_activity_v2_web/migration.sql')
  assert.doesNotMatch(additive, /\b(?:DROP|RENAME|TRUNCATE|DELETE|UPDATE)\s+(?:TABLE|COLUMN|FROM|`)/i)
  assert.match(additive, /TopicReward_activity_entry_user_key/)
  const lottery = readTopicLotteryMigrationPhases(root).map((phase) => phase.sql).join('\n')
  assert.doesNotMatch(lottery, /\b(?:DROP|RENAME|TRUNCATE|DELETE|UPDATE)\s+(?:TABLE|COLUMN|FROM|`)/i)
  assert.match(lottery, /TopicLotteryEligibility_activity_user_key/)
  assert.match(lottery, /TopicLotteryDraw_activity_key/)
  assert.match(lottery, /TopicLotteryWinner_slot_key/)
})
