
import assert from 'node:assert/strict'

const groups = ['notifications', 'forum']
export function normalizeCoverage(rows) {
  const out = {}
  for (const { source, scope, family, requests } of rows) {
    if (!['digest','prepared'].includes(source) || !['fixture','null-schema','other-schema','not-applicable'].includes(scope) || !groups.includes(family)) continue
    const raw = String(requests), n = Number(raw)
    if (/^\d+$/.test(raw) && Number.isSafeInteger(n)) out[[source,scope,family].join(':')] = n
  }
  return out
}
function increments(before,after) {
  if (!before || !after) return null
  return Object.fromEntries(Object.entries(after).flatMap(([key,end]) => {
    if (!Number.isSafeInteger(end)) return []
    const start = before[key] ?? 0
    return end >= start ? [[key,end-start]] : []
  }))
}
export async function verifyCoverage({ snapshot, preparedRead, notificationRead, forumRead }) {
  const s0=await snapshot()
  await preparedRead()
  const s1=await snapshot()
  await notificationRead()
  const s2=await snapshot()
  await forumRead()
  const s3=await snapshot()
  const prepared=increments(s0,s1), notifications=increments(s1,s2), forum=increments(s2,s3)
  const checks={
    prepared: (prepared?.['digest:fixture:notifications'] ?? 0)>0,
    notifications: (notifications?.['digest:fixture:notifications'] ?? 0)>0,
    forum: (forum?.['digest:fixture:forum'] ?? 0)>0,
  }
  return {phase:'qa-digest-coverage', prepared, notifications, forum, checks, covered:Object.values(checks).every(Boolean)}
}

export async function safeCoverage({ env, db }) {
  assert.equal(env.PACKET_LOAD_QA_ACK,'disposable-local-database')
  assert.equal(env.PACKET_LOAD_QA_DATABASE_URL,'mysql://root:packet-hosted-disposable@127.0.0.1:3306/redemption_packet_load_qa')
  try {
    const consumer=await db.$queryRaw`SELECT ENABLED FROM performance_schema.setup_consumers WHERE NAME='statements_digest'`
    if (consumer[0]?.ENABLED!=='YES') return null
    const rs=await db.$queryRaw`
      SELECT source, scope, family, SUM(requests) AS requests FROM (
        SELECT 'digest' AS source,
          CASE WHEN SCHEMA_NAME = 'redemption_packet_load_qa' THEN 'fixture'
               WHEN SCHEMA_NAME IS NULL THEN 'null-schema' ELSE 'other-schema' END AS scope,
          CASE WHEN LOWER(DIGEST_TEXT) LIKE '%systemnotification%' THEN 'notifications'
               WHEN LOWER(DIGEST_TEXT) LIKE '%\`post\`%' OR LOWER(DIGEST_TEXT) LIKE '%\`board\`%' THEN 'forum' END AS family,
          COUNT_STAR AS requests FROM performance_schema.events_statements_summary_by_digest
        UNION ALL
        SELECT 'prepared' AS source,'not-applicable' AS scope,
          CASE WHEN LOWER(SQL_TEXT) LIKE '%systemnotification%' THEN 'notifications'
               WHEN LOWER(SQL_TEXT) LIKE '%\`post\`%' OR LOWER(SQL_TEXT) LIKE '%\`board\`%' THEN 'forum' END AS family,
          COUNT_EXECUTE AS requests FROM performance_schema.prepared_statements_instances
      ) AS statement_families
      WHERE family IS NOT NULL
      GROUP BY source,scope,family
    `
    return normalizeCoverage(rs)
  } catch { return null }
}
