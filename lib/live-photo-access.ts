type LivePhotoVisibility = {
  ownerId: string
  PostMedia: { Post: { isDeleted: boolean; moderationStatus: string; publicationStatus: string; visibility?: string | null } }[]
}

/** Apply the same visibility policy to both cover and video. */
export function mayViewLivePhoto(asset: LivePhotoVisibility, userId: string | null, isPrivileged: boolean, canReviewPosts = false) {
  if (isPrivileged || (userId && asset.ownerId === userId)) return true
  // A delegated reviewer can see pending posts, never an unattached draft.
  if (canReviewPosts && asset.PostMedia.some(({ Post }) => !Post.isDeleted && Post.moderationStatus === 'PENDING')) return true
  // 「仅自己可见」的帖子仍在审核通过/已发布状态，必须额外检查 visibility，
  // 否则知道 assetId 的任何人仍能拿走实况照片的封面与视频。
  return asset.PostMedia.some(({ Post }) => (
    !Post.isDeleted
    && Post.moderationStatus === 'APPROVED'
    && Post.publicationStatus === 'PUBLISHED'
    && (Post.visibility ?? 'PUBLIC') === 'PUBLIC'
  ))
}
