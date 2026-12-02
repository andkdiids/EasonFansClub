/**
 * 兑换成功通知补发（默认 dry-run）。
 *
 * 用法：
 *   tsx scripts/backfill-redemption-notifications.ts --operator-id <adminUserId>
 *   tsx scripts/backfill-redemption-notifications.ts --operator-id <adminUserId> --apply [--limit 2000]
 *
 * 只写缺失的 Notification；不触碰兑换码、兑换记录、勋章、挂号费或兑换时间。
 */
import { backfillRedemptionNotifications } from '@/lib/redemption-notifications'
import { prisma } from '@/lib/prisma'

function argument(name: string) {
  const index = process.argv.indexOf(name)
  if (index >= 0) return process.argv[index + 1]
  const prefixed = process.argv.find((value) => value.startsWith(`${name}=`))
  return prefixed ? prefixed.slice(name.length + 1) : undefined
}

async function main() {
  const operatorId = argument('--operator-id')
  if (!operatorId) throw new Error('缺少 --operator-id（执行补发的管理员用户 ID）')
  const apply = process.argv.includes('--apply')
  const limit = Number(argument('--limit') || 2000)
  const result = await backfillRedemptionNotifications({ apply, operatorId, limit })
  console.log(JSON.stringify(result, null, 2))
  await prisma.$disconnect()
}

main().catch(async (error) => {
  console.error(error)
  await prisma.$disconnect()
  process.exitCode = 1
})
