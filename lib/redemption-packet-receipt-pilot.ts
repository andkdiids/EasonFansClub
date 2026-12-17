// Keep rollout account-only and fail closed. Do not log account IDs or configuration.
export function packetReceiptPilotEnabled(userId: string, mode = process.env.REDEMPTION_PACKET_RECEIPT_PILOT, cohort = process.env.REDEMPTION_PACKET_RECEIPT_PILOT_ACCOUNTS) {
  if (mode !== '1' || !cohort || !userId) return false
  const ids = cohort.split(',').map(id => id.trim())
  return ids.length <= 16 && ids.every(id => /^[a-zA-Z0-9_-]{10,64}$/.test(id)) &&
    new Set(ids).size === ids.length && ids.includes(userId)
}
