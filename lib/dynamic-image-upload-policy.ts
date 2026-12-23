export const DYNAMIC_IMAGE_MODULES = [
  'avatar', 'profile-background', 'post', 'comment', 'avatar-frame', 'badge',
  'virtual-item', 'virtual-gift', 'activity-cover', 'packet-cover', 'announcement',
  'site-image', 'feedback', 'today-image', 'hero-media', 'content-image',
] as const
export type DynamicImageModule = typeof DYNAMIC_IMAGE_MODULES[number]
export type DynamicImageActor = Readonly<{ id: string; role: string; groupIds?: readonly string[] }>
export type DynamicImageGrant = Readonly<{
  module: DynamicImageModule
  userIds?: readonly string[]
  groupIds?: readonly string[]
  roles?: readonly string[]
  allUsers?: boolean
}>
export type DynamicImagePolicy = Readonly<{
  enabled: boolean
  ordinaryUploadsEnabled: boolean
  grants: readonly DynamicImageGrant[]
}>
export const DEFAULT_DYNAMIC_IMAGE_POLICY: DynamicImagePolicy = {
  enabled: true, ordinaryUploadsEnabled: false, grants: [],
}
/** Caller supplies only trusted authenticated identity and actual server-owned module. */
export function mayUploadDynamicImage(
  actor: DynamicImageActor | null, module: DynamicImageModule,
  policy: DynamicImagePolicy = DEFAULT_DYNAMIC_IMAGE_POLICY,
): boolean {
  if (!actor?.id || !DYNAMIC_IMAGE_MODULES.includes(module) || !policy.enabled) return false
  if (actor.role === 'ADMIN' || actor.role === 'SUPER_ADMIN') return true
  if (!policy.ordinaryUploadsEnabled) return false
  return policy.grants.some(grant => grant.module === module && (
    grant.allUsers === true || grant.userIds?.includes(actor.id) ||
    grant.roles?.includes(actor.role) || grant.groupIds?.some(group => actor.groupIds?.includes(group))
  ))
}
export type DynamicUploadDecision =
  | { action: 'legacy-static' }
  | { action: 'deny'; code: 'DYNAMIC_UPLOAD_FORBIDDEN' | 'DYNAMIC_FORMAT_UNSUPPORTED' }
  | { action: 'preserve-original'; contentType: 'image/gif'; extension: 'gif' }
/** Actual validated decoder metadata/container animation detection, never client MIME. */
export function decideDynamicUpload(
  actor: DynamicImageActor | null, module: DynamicImageModule,
  detected: Readonly<{ format: string; animated: boolean }>,
  policy: DynamicImagePolicy = DEFAULT_DYNAMIC_IMAGE_POLICY,
): DynamicUploadDecision {
  if (detected.format !== 'gif' && !detected.animated) return { action: 'legacy-static' }
  if (!mayUploadDynamicImage(actor, module, policy)) return { action: 'deny', code: 'DYNAMIC_UPLOAD_FORBIDDEN' }
  if (detected.format !== 'gif') return { action: 'deny', code: 'DYNAMIC_FORMAT_UNSUPPORTED' }
  return { action: 'preserve-original', contentType: 'image/gif', extension: 'gif' }
}
/** Caller must validate complete GIF frames and enforce server runtime limits first.
 * An immutable scoped directory avoids cross-resource overwrites. Non-source name
 * avoids legacy source.webp variant URL derivation. This returns exact bytes.
 */
export function originalDynamicImageObject(directory: string, bytes: Buffer, decision: DynamicUploadDecision) {
  if (decision.action !== 'preserve-original') throw new Error('dynamic original upload not authorized')
  if (!/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/.test(directory)) throw new Error('invalid object directory')
  if (bytes.length < 14 || !/^GIF8[79]a$/.test(bytes.subarray(0, 6).toString('ascii'))) throw new Error('invalid GIF signature')
  return { key: directory + '/motion-original.gif', body: bytes, contentType: decision.contentType }
}
