import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { PrismaClient } from '@prisma/client'
import { parse } from 'dotenv'

/** Aggregate-only: no account, recipe, balance, or order records are returned. */
export async function verifySpecialPrescriptionPreflight(db) {
  const [migrations] = await db.$queryRaw`
    SELECT COUNT(DISTINCT migration_name) AS migrationCount
    FROM _prisma_migrations
    WHERE migration_name IN ('20261219141500_special_daily_prescription', '20261219141600_preserve_special_prescription_rolls')
      AND finished_at IS NOT NULL AND rolled_back_at IS NULL
  `
  if (String(migrations?.migrationCount) !== '2') throw new Error('MIGRATIONS_NOT_PROVEN')
  const [state] = await db.$queryRaw`
    SELECT COUNT(*) AS scheduledCount FROM SpecialPrescriptionDay
    WHERE (enabled = TRUE OR lockedAt IS NOT NULL)
      AND dateKey >= DATE_FORMAT(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 8 HOUR), '%Y-%m-%d')
  `
  if (String(state?.scheduledCount) !== '0') throw new Error('EMPTY_SCHEDULE_NOT_PROVEN')
  return { migrations: 2, currentOrFutureEnabledOrLocked: 0 }
}

async function main() {
  const env = parse(readFileSync('.env', 'utf8'))
  if (env.DAILY_PRESCRIPTION_SPECIAL_V2 !== undefined && env.DAILY_PRESCRIPTION_SPECIAL_V2 !== '0') throw Error('FLAG_CONFIG_AMBIGUOUS')
  const datasourceUrl = env.DATABASE_URL
  if (!datasourceUrl || new URL(datasourceUrl).protocol !== 'mysql:') throw Error('CONFIG_INVALID')
  const db = new PrismaClient({ datasourceUrl, log: [] })
  try {
    console.log(JSON.stringify(await verifySpecialPrescriptionPreflight(db)))
  } finally {
    await db.$disconnect()
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error('SPECIAL_PRESCRIPTION_READ_ONLY_PREFLIGHT_FAILED')
    process.exitCode = 1
  })
}
