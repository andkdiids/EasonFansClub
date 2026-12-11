import assert from 'node:assert/strict'
import { prisma } from '../../lib/prisma'
import { runExclusiveDeadlineSweep } from '../../lib/shun-notify-worker'

async function main() {
  assert.equal(process.env.SHUN_PACK_MYSQL_QA, '1')
  assert.notEqual(process.env.NODE_ENV, 'production')
  const url = new URL(process.env.DATABASE_URL ?? '')
  assert.equal(url.protocol, 'mysql:')
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname))
  assert.equal(url.pathname, '/ecfc_shun_pack_qa')
  const clock = new Date(process.argv[2] ?? '')
  assert.ok(Number.isFinite(clock.getTime()))
  try { await runExclusiveDeadlineSweep(clock) }
  finally { await prisma.$disconnect() }
}

void main().catch(error => {
  console.error('isolated sweep child failed', error instanceof Error ? error.name : 'Unknown')
  process.exitCode = 1
})
