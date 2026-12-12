// This is a reader-compatibility contract, not a release SHA.
export const PROFILE_COLLECTION_PRIVACY_READ_FLOOR = 'reader-v1'

export function privateProfileCollectionWritesEnabled() {
  // The previous safe reader does not recognize this policy. It cannot start
  // accepting private writes if PM2 keeps the new process variable on rollback.
  return process.env.PROFILE_POST_COLLECTION_WRITE_POLICY === PROFILE_COLLECTION_PRIVACY_READ_FLOOR
}
