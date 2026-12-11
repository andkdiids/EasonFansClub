import 'dotenv/config'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { PrismaClient } from '@prisma/client'
import { inspectReviewedShunMetadata } from './shun-reviewed-schema.mjs'

const reviewed = [
  ['20261210185000_add_shun_item_pack_purchase', '315c43c6f0f9b076e28350eca03c6bb9f9785923dbb5c6d7ea2ebdfc882c08d6'],
  ['20261210204000_add_shun_exclusive_challenge', 'b9df8b1845f65a7e7ad7bcf14f57c6ddf6b6ccf2637f2f5be6f837095d9c2830'],
]

async function main() {
  const db = new PrismaClient({ log: [] })
  try {
    const sql = await Promise.all(reviewed.map(async ([name, sha]) => {
      const bytes = await readFile('prisma/migrations/' + name + '/migration.sql')
      if (createHash('sha256').update(bytes).digest('hex') !== sha) throw new Error('DARK_SHUN_SHAPE_MANIFEST_UNVERIFIED')
      return bytes.toString('utf8')
    }))
    const result = await db.$queryRaw`SELECT @@lower_case_table_names AS mode`
    await inspectReviewedShunMetadata(db, sql[0], sql[1], Number(result[0]?.mode))
    console.log('SHUN_PACK_REVIEWED_SCHEMA_READONLY=VERIFIED')
  } finally {
    await db.$disconnect()
  }
}
main().catch(error => {
  console.error('SHUN_PACK_REVIEWED_SCHEMA_READONLY_FAILED=' + (/^DARK_SHUN_SHAPE_[A-Z_]+$/.test(error?.message) ? error.message : 'UNVERIFIED'))
  process.exitCode = 1
})
