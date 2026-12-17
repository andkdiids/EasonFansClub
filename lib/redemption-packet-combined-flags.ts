// Server-only switches: an activated reader floor is a deployment decision,
// not a flag the browser can send. Missing/misspelled values always fail closed.
export const combinedReaderFloor = 'combined-reader-v1'

export function combinedPacketControls(env: NodeJS.ProcessEnv = process.env) {
  const isolated = env.NODE_ENV === 'test' && env.REDEMPTION_PACKET_COMBINED_QA === '1'
  const readersReady = env.REDEMPTION_PACKET_COMBINED_ROLLOUT === combinedReaderFloor
  const drafts = (readersReady || env.NODE_ENV === 'test') && env.REDEMPTION_PACKET_COMBINED_DRAFTS === '1'
  const claims = isolated || (readersReady && env.REDEMPTION_PACKET_COMBINED_CLAIMS === '1')
  const publish = isolated || (drafts && claims && env.REDEMPTION_PACKET_COMBINED_PUBLISH === '1')
  return {drafts,claims,publish}
}
