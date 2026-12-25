import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'

export const ordinaryReceiptProtocol = 'ORDINARY_POINTS_RECEIPT_V1'
export const ordinaryReceiptKey = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i

export function ordinaryReceiptViewerScope(userId: string) {
  return createHash('sha256').update('ordinary-points-packet:v1:' + userId).digest('hex')
}

export function ordinaryReceiptPilotEnabled(userId: string, mode = process.env.REDEMPTION_PACKET_RECEIPT_PILOT, cohort = process.env.REDEMPTION_PACKET_RECEIPT_PILOT_ACCOUNTS) {
  if (mode !== '1' || !cohort || !userId) return false
  const ids = cohort.split(',').map(id => id.trim())
  return ids.length <= 16 && ids.every(id => /^[a-zA-Z0-9_-]{10,64}$/.test(id)) &&
    new Set(ids).size === ids.length && ids.includes(userId)
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

export function supportsOrdinaryReceipt(packet: {perUser:number; fixedReward:Prisma.JsonValue; minimumPoints:number}) {
  const reward = object(packet.fixedReward)
  return packet.perUser === 1 && (reward?.type === 'POINTS' ||
    (packet.minimumPoints > 0 && (packet.fixedReward === null || reward?.type === 'RANDOM_POINTS')))
}

type Claim = {id:string; packetId:string; userId:string; requestKey:string; pointsAmount:number; status:string; createdAt:Date; rewardSnapshot:Prisma.JsonValue; journal:Prisma.JsonValue}
type Ledger = {userId:string; points:number; before:number; after:number; action:string; businessKey:string|null}

export function checkOrdinaryReceipt(claim: Claim, log: Ledger|null) {
  const reward = object(claim.rewardSnapshot), journal = object(claim.journal)
  if (claim.status !== 'GRANTED' || !Number.isSafeInteger(claim.pointsAmount) || claim.pointsAmount <= 0 ||
      reward?.type !== 'POINTS' || reward.pointsAmount !== claim.pointsAmount || !log) return null
  const key = 'redemption:packet-' + claim.id
  if ((journal?.pointsBusinessKey != null && journal.pointsBusinessKey !== key) ||
      log.businessKey !== key || log.action !== 'USER_REWARD' || log.userId !== claim.userId ||
      log.points !== claim.pointsAmount || log.after - log.before !== log.points) return null
  return {state:'CONFIRMED' as const, status:'GRANTED' as const, packetId:claim.packetId, id:claim.id,
    requestKey:claim.requestKey, createdAt:claim.createdAt, pointsAmount:claim.pointsAmount, reward:claim.rewardSnapshot}
}

export async function checkedOrdinaryReceipt(db: Pick<Prisma.TransactionClient,'pointLog'>, claim: Claim) {
  const log = await db.pointLog.findUnique({where:{businessKey:'redemption:packet-'+claim.id},
    select:{businessKey:true,action:true,userId:true,points:true,before:true,after:true}})
  return checkOrdinaryReceipt(claim,log)
}
