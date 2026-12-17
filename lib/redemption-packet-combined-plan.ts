import type { Prisma } from '@prisma/client'
import { combinedPacketControls } from './redemption-packet-combined-flags'
import { generateCombinedPacketPool } from './redemption-packet-combined-allocation'
import type { CombinedPacketConfig } from './redemption-packet-combined-config'

export const combinedPacketType = 'COMBINED_V1'

export function isCombinedPacketReward(raw: unknown) {
  return Boolean(raw && typeof raw === 'object' && !Array.isArray(raw) && 'type' in raw && raw.type === combinedPacketType)
}

export function combinedDraftsEnabled() {
  return combinedPacketControls().drafts
}

export function buildCombinedPacketDistribution(config: CombinedPacketConfig) {
  const groupOrdinals = new Map(config.groups.map((group, i) => [group.key, i]))
  let remainder = config.budget
  const amounts = generateCombinedPacketPool(config).map(({ groupKey, amount }) => {
    const ordinal = groupOrdinals.get(groupKey)
    if (ordinal === undefined || amount > remainder) throw new Error('INVALID_COMBINED_PACKET_PLAN')
    const row = [remainder, amount, ordinal]
    remainder -= amount
    return row
  })
  if (remainder !== 0) throw new Error('INVALID_COMBINED_PACKET_PLAN')
  return amounts
}

// The packet row must already be locked by the caller. Fetch exactly the slot
// being allocated, not the whole private plan.
export async function readCombinedPacketSlot(tx: Prisma.TransactionClient, packetId: string, slot: number, remainingBudget: number, numGroups: number) {
  if (!Number.isSafeInteger(slot) || slot < 1) throw new Error('INVALID_COMBINED_PACKET_SLOT')
  const path = '$[' + (slot - 1) + ']'
  const [row] = await tx.$queryRaw<{ budget: bigint | null; amount: bigint | null; ordinal: bigint | null }[]>`
    SELECT CAST(JSON_UNQUOTE(JSON_EXTRACT(amounts, CONCAT(${path}, '[0]'))) AS UNSIGNED) AS budget,
           CAST(JSON_UNQUOTE(JSON_EXTRACT(amounts, CONCAT(${path}, '[1]'))) AS UNSIGNED) AS amount,
           CAST(JSON_UNQUOTE(JSON_EXTRACT(amounts, CONCAT(${path}, '[2]'))) AS UNSIGNED) AS ordinal
    FROM RedemptionPacketDistribution WHERE packetId = ${packetId}
      AND JSON_TYPE(JSON_EXTRACT(amounts, CONCAT(${path}, '[0]'))) = 'INTEGER'
      AND JSON_TYPE(JSON_EXTRACT(amounts, CONCAT(${path}, '[1]'))) = 'INTEGER'
      AND JSON_TYPE(JSON_EXTRACT(amounts, CONCAT(${path}, '[2]'))) = 'INTEGER'`
  if (row?.budget == null || row.amount == null || row.ordinal == null) throw new Error('INVALID_COMBINED_PACKET_SLOT')
  const budget = Number(row.budget), amount = Number(row.amount), ordinal = Number(row.ordinal)
  if (budget !== remainingBudget || !Number.isSafeInteger(amount) || amount < 0 || amount > budget ||
      !Number.isSafeInteger(ordinal) || ordinal < 0 || ordinal >= numGroups) throw new Error('INVALID_COMBINED_PACKET_SLOT')
  return { amount, ordinal }
}
