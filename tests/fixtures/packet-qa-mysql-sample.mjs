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
    console.log(JSON.stringify(normalize(rows)))
  } catch {
    // No publication of driver errors: they may embed connection info.
    console.log('{}')
  } finally {
    await prisma?.$disconnect().catch(() => undefined)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
