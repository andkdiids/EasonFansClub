/** Visibility reads must remain unconditional. This marker is a deployment attestation. */
export const PROFILE_COLLECTION_PRIVACY_READ_FLOOR = 'reader-v1'
export function privateProfileCollectionWritesEnabled() {
  return process.env.PROFILE_PRIVATE_COLLECTIONS_READ_FLOOR === PROFILE_COLLECTION_PRIVACY_READ_FLOOR
    && process.env.PROFILE_PRIVATE_COLLECTIONS_ENABLED === '1'
}
