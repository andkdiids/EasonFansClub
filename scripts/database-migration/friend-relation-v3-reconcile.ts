/** Reviewed exact projection repairs. Default only reads. Never repairs FriendFollow. */
import { closeSync, fsyncSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { PrismaClient } from '@prisma/client'
import { reconcileRelationEntry, type ReconciliationEntry } from '../../lib/relation-reconciliation'
const args = process.argv.slice(2)
const option = (name: string) => args[args.indexOf(name) + 1]
async function main() {
  if (!args.includes('--plan')) throw new Error('--plan reviewed.json is required')
  const plan = JSON.parse(readFileSync(option('--plan'), 'utf8')) as ReconciliationEntry[]
  const db = new PrismaClient({ datasources: { db: { url: process.env.FRIEND_V3_DATABASE_URL || process.env.DATABASE_URL } } })
  const results = []
  try {
    for (const entry of plan) {
      if (!args.includes('--apply')) { results.push({ a: entry.a, b: entry.b, result: entry.approvedEvidence ? 'DRY_RUN' : 'QUARANTINED', entry }); continue }
      if (!args.includes('--journal')) throw new Error('--journal durable.jsonl is required for apply/rollback')
      const fd = openSync(option('--journal'), 'a', 0o600)
      try {
        writeSync(fd, JSON.stringify({ at: new Date(), phase: 'INTENT', rollback: args.includes('--rollback'), entry }) + '\n'); fsyncSync(fd)
        const result = await reconcileRelationEntry(db, entry, args.includes('--rollback'))
        const row = { at: new Date(), a: entry.a, b: entry.b, result }
        writeSync(fd, JSON.stringify({ phase: 'RESULT', ...row }) + '\n'); fsyncSync(fd)
        results.push(row)
      } finally { closeSync(fd) }
    }
  } finally { await db.$disconnect() }
  const report = JSON.stringify(results, null, 2)
  if (args.includes('--out')) writeFileSync(option('--out'), report + '\n')
  console.log(report)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
