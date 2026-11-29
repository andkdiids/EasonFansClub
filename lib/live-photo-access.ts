type LivePhotoVisibility = {
  ownerId: string
  PostMedia: { Post: { isDeleted: boolean; moderationStatus: string; publicationStatus: string } }[]
}

/** Apply the same visibility policy to both cover and video. */
export function mayViewLivePhoto(asset: LivePhotoVisibility, userId: string | null, isPrivileged: boolean, canReviewPosts = false) {
  if (isPrivileged || (userId && asset.ownerId === userId)) return true
  // A delegated reviewer can see pending posts, never an unattached draft.
  if (canReviewPosts && asset.PostMedia.some(({ Post }) => !Post.isDeleted && Post.moderationStatus === 'PENDING')) return true
  return asset.PostMedia.some(({ Post }) => !Post.isDeleted && Post.moderationStatus === 'APPROVED' && Post.publicationStatus === 'PUBLISHED')
}
