// Server-only switches: an activated reader floor is a deployment decision,
// not a flag the browser can send. Explicit environment overrides fail closed.
export const combinedReaderFloor = 'combined-reader-v1'

export function combinedPacketControls(env: NodeJS.ProcessEnv = process.env) {
  // Protected release 9b3cc88 established the draft stage and compatible
  // reader on Web and Worker. This release opens publishing and claiming. An explicit
  // deployment override (including a typo or 0) uses the fail-closed env path.
  if (env.NODE_ENV === 'production' && [
    env.REDEMPTION_PACKET_COMBINED_ROLLOUT, env.REDEMPTION_PACKET_COMBINED_DRAFTS,
    env.REDEMPTION_PACKET_COMBINED_CLAIMS, env.REDEMPTION_PACKET_COMBINED_PUBLISH,
  ].every(value => value === undefined)) {
    return {drafts:true,claims:true,publish:true}
  }
  const isolated = env.NODE_ENV === 'test' && env.REDEMPTION_PACKET_COMBINED_QA === '1'
  const readersReady = env.REDEMPTION_PACKET_COMBINED_ROLLOUT === combinedReaderFloor
  const drafts = (readersReady || env.NODE_ENV === 'test') && env.REDEMPTION_PACKET_COMBINED_DRAFTS === '1'
  const claims = isolated || (readersReady && env.REDEMPTION_PACKET_COMBINED_CLAIMS === '1')
  const publish = isolated || (drafts && claims && env.REDEMPTION_PACKET_COMBINED_PUBLISH === '1')
  return {drafts,claims,publish}
}
