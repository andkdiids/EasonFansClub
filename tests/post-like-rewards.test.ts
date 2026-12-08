import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path: string) => readFileSync(path, 'utf8')
const postLikeRoute = read('app/api/posts/[postId]/like/route.ts')
const likeNotifications = read('lib/like-notifications.ts')
const postLikeWrite = read('lib/forum-post-like.ts')

const forbiddenRewardEffects = /awardRegistrationFee|awardExperience|POST_LIKE_RECEIVED|postLikeReceived|tx\.pointLog\.(?:create|update)|tx\.user\.update/

test('A liking B post creates Like, updates count, notifies, and grants the bounded actor reward', () => {
  assert.match(postLikeWrite, /await tx\.like\.create\(/)
  assert.match(postLikeWrite, /await tx\.like\.count\(/)
  assert.match(postLikeWrite, /await tx\.post\.update\(/)
  assert.match(postLikeRoute, /syncLikeNotification\(/)
  assert.match(likeNotifications, /getLikeNotificationKey\(/)
  assert.match(likeNotifications, /upsertNotificationWithDb\(/)
  assert.match(read('lib/notification-write.ts'), /db\.notification\.upsert\(/)
  assert.match(likeNotifications, /type: 'LIKE'/)
  assert.match(postLikeWrite, /taskCode: 'POST_LIKED'/)
  assert.match(postLikeWrite, /taskCode: 'POST_LIKE_ACTIVE'/)
  assert.match(postLikeWrite, /sourceEventId: 'post:' \+ postId \+ ':date:' \+ dateKey/)
  assert.match(postLikeWrite, /if \(post\.authorId !== userId\)/)
  assert.doesNotMatch(postLikeWrite, forbiddenRewardEffects)
})

test('取消帖子点赞只删除 Like 并刷新数量，双方积分和经验保持不变', () => {
  assert.match(postLikeWrite, /await tx\.like\.deleteMany\(/)
  assert.match(postLikeWrite, /await tx\.like\.count\(/)
  assert.match(postLikeWrite, /await tx\.post\.update\(/)
  assert.match(postLikeRoute, /void syncLikeNotification\(input\)/)
  assert.doesNotMatch(postLikeRoute, /syncLikeNotification\([\s\S]*'unlike'/)
  assert.doesNotMatch(postLikeRoute, /await syncLikeNotification\(/)
  assert.doesNotMatch(postLikeWrite, forbiddenRewardEffects)
})

test('重复点赞保持幂等，不进入创建或任何奖励副作用', () => {
  assert.match(postLikeWrite, /const changed = Boolean\(existing\) !== desired/)
  assert.match(postLikeWrite, /if \(changed && desired\)/)
  assert.match(postLikeWrite, /const notifiedUserId = changed /)
  assert.match(postLikeWrite, /if \(desired && notifiedUserId\)/)
  assert.doesNotMatch(postLikeWrite, forbiddenRewardEffects)
})

test('其他点赞互动继续只保留既有被动奖励，帖子点赞新增行为奖励走统一成长服务', () => {
  assert.match(postLikeRoute, /setForumPostLike\(/)
  assert.match(postLikeWrite, /grantGrowthReward/)
  for (const path of [
    'app/api/replies/[replyId]/like/route.ts',
    'app/api/daily-messages/[messageId]/like/route.ts',
    'app/api/profile-wall/[messageId]/like/route.ts',
    'app/api/music/reviews/[reviewId]/interactions/route.ts',
  ]) {
    assert.doesNotMatch(read(path), forbiddenRewardEffects, path)
  }
  assert.doesNotMatch(read('lib/points.ts'), /postLikeReceived/)
})

test('评论奖励路径仍保留，未被点赞修复移除', () => {
  const replyRoute = read('app/api/posts/[postId]/replies/route.ts')
  const deleteReplyRoute = read('app/api/replies/[replyId]/route.ts')
  const rewards = read('lib/community-rewards.ts')

  assert.match(replyRoute, /awardCommunityCommentRewards\(/)
  assert.match(deleteReplyRoute, /reverseCommunityCommentRewards\(/)
  assert.match(rewards, /action: 'POST_COMMENT_RECEIVED'/)
  assert.match(rewards, /action: 'COMMENT_POST'/)
})

test('精华奖励路径仍保留挂号费和经验奖励', () => {
  const featureRoute = read('app/api/posts/[postId]/route.ts')
  const rewards = read('lib/community-rewards.ts')

  assert.match(featureRoute, /awardFeaturedPostRewards\(/)
  assert.match(rewards, /action: 'FEATURED_POST'/)
  assert.match(rewards, /sourceType: EXPERIENCE_REWARD_SOURCES\.FEATURED_POST/)
})
