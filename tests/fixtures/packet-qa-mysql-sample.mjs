/** Status counters from the isolated MySQL service, never the production database. */
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const counters = ['Innodb_row_lock_waits', 'Innodb_row_lock_time', 'Connections',
  'Aborted_connects', 'Connection_errors_max_connections']
const gauges = ['Threads_connected', 'Threads_running', 'Innodb_row_lock_current_waits', 'Uptime']

export function disposableUrl(env) {
  if (env.PACKET_LOAD_QA_ACK !== 'disposable-local-database' ||
      env.PACKET_LOAD_QA_DATABASE_URL !== 'mysql://root:packet-hosted-disposable@127.0.0.1:3306/redemption_packet_load_qa') return null
  const url = new URL(env.PACKET_LOAD_QA_DATABASE_URL)
  url.searchParams.set('connection_limit', '1')
  url.searchParams.set('pool_timeout', '2')
  url.searchParams.set('connect_timeout', '2')
  return url.href
}

export function normalize(rows) {
  const out = {}
  for (const row of rows) {
    const name = [...counters, ...gauges].find(n => n.toLowerCase() === String(row.Variable_name).toLowerCase())
    if (!name) continue
    const raw = String(row.Value)
    if (!/^\d{1,19}$/.test(raw)) continue
    const n = Number(raw)
    if (Number.isSafeInteger(n)) out[name] = n
  }
  return out
}
const sqlMetrics = ['queryCount','wallPs','lockPs','rowsExamined']
const buckets = ['notification-tables','packet-tables','forum-tables']
export function sqlTotals(rows) {
  const byBucket=new Map(rows.filter(row => buckets.includes(row.bucket)).map(row => [row.bucket,row]))
  return Object.fromEntries(buckets.map(bucket => [bucket, Object.fromEntries(sqlMetrics.map(k => {
    const row=byBucket.get(bucket)
    if (!row) return [k,0]
    const value=String(row[k]), n=Number(value)
    return [k,/^\d+$/.test(value)&&Number.isSafeInteger(n)?n:null]
  }))]))
}
const valid = value => Number.isSafeInteger(value) && value >= 0
const endpoint = value => valid(value) ? value : null

export function summarize(mode, before, after) {
  const uptimeOk = valid(before.Uptime) && valid(after.Uptime) && after.Uptime >= before.Uptime
  return { phase: 'qa-mysql-arm', mode,
    scope: 'disposable-instance-after-readiness-through-test-fixture-cleanup',
    counters: Object.fromEntries(counters.map(name => {
      const a = before[name], b = after[name]
      return [name, uptimeOk && valid(a) && valid(b) && b >= a ? b - a : null]
    })),
    gauges: Object.fromEntries(gauges.map(name => [name, { start: endpoint(before[name]), end: endpoint(after[name]) }])),
    status: !uptimeOk || !Object.keys(before).length || !Object.keys(after).length ? 'unsupported-or-reset' : 'observed',
    ...(before.sql || after.sql ? { statementFamilies: Object.fromEntries(buckets.map(bucket => [bucket,
      Object.fromEntries(sqlMetrics.map(k => {
        const a=before.sql?.[bucket]?.[k], b=after.sql?.[bucket]?.[k]
        return [k, uptimeOk && valid(a) && valid(b) && b>=a ? b-a : null]
      }))])), statementNote: 'Global statement families, not request attribution or Prisma pool wait; times in picoseconds' } : {}),
    observerConnectionsIncluded: true, rowLockTimeUnit: 'milliseconds',
    note: 'null means unavailable; gauge endpoints are not peaks or pool utilization' }
}

function readSnapshot(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) ?? {} } catch { return {} }
}

async function main() {
  const [action, mode, before, after] = process.argv.slice(2)
  if (action === 'report' && ['baseline', 'split'].includes(mode)) {
    console.log(JSON.stringify(summarize(mode, readSnapshot(before), readSnapshot(after))))
    return
  }
  const url = disposableUrl(process.env)
  if (action !== 'snapshot' || !url) return
  let prisma
  try {
    const { PrismaClient } = await import('@prisma/client')
    prisma = new PrismaClient({ datasources: { db: { url } }, log: [] })
    const rows = await prisma.$queryRaw`SHOW GLOBAL STATUS WHERE Variable_name IN
      ('Innodb_row_lock_waits', 'Innodb_row_lock_time', 'Connections', 'Aborted_connects',
       'Connection_errors_max_connections', 'Threads_connected', 'Threads_running',
       'Innodb_row_lock_current_waits', 'Uptime')`
    const summary = normalize(rows)
    if (process.env.PACKET_LOAD_QA_PHASES === '1') {
      try {
        const enabled=await prisma.$queryRaw`SELECT ENABLED FROM performance_schema.setup_consumers WHERE NAME = 'statements_digest'`
        if (enabled[0]?.ENABLED !== 'YES') throw new Error('digest consumer disabled')
        const active = await prisma.$queryRaw`
          SELECT bucket, SUM(COUNT_STAR) AS queryCount, SUM(SUM_TIMER_WAIT) AS wallPs,
            SUM(SUM_LOCK_TIME) AS lockPs, SUM(SUM_ROWS_EXAMINED) AS rowsExamined
          FROM (
            SELECT CASE
              WHEN DIGEST_TEXT LIKE '%SystemNotification%' THEN 'notification-tables'
              WHEN DIGEST_TEXT LIKE '%RedemptionPacket%' THEN 'packet-tables'
              WHEN DIGEST_TEXT LIKE '%\`Post\`%' OR DIGEST_TEXT LIKE '%\`Board\`%' THEN 'forum-tables'
            END AS bucket, COUNT_STAR, SUM_TIMER_WAIT, SUM_LOCK_TIME, SUM_ROWS_EXAMINED
            FROM performance_schema.events_statements_summary_by_digest
            WHERE SCHEMA_NAME = 'redemption_packet_load_qa'
          ) AS families
          WHERE bucket IS NOT NULL GROUP BY bucket
        `
        summary.sql=sqlTotals(active)
      } catch { summary.sql={} }
    }
    console.log(JSON.stringify(summary))
  } catch {
    // No publication of driver errors: they may embed connection info.
    console.log('{}')
  } finally {
    await prisma?.$disconnect().catch(() => undefined)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
