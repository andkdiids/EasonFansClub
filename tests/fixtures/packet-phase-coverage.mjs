import assert from 'node:assert/strict'

const groups = ['notifications', 'forum']
const fixture = 'mysql://root:packet-hosted-disposable@127.0.0.1:3306/redemption_packet_load_qa'
function assertDisposable(env) {
  assert.equal(env.PACKET_LOAD_QA_ACK,'disposable-local-database')
  assert.equal(env.PACKET_LOAD_QA_DATABASE_URL,fixture)
}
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
  const keys=[...new Set([...Object.keys(before),...Object.keys(after)])]
  return Object.fromEntries(keys.map(key => {
    const start=before[key]??0, end=after[key]
    return [key, Number.isSafeInteger(end) && end >= start ? end-start : null]
  }))
}
export async function verifyCoverage({ snapshot, preparedRead, notificationRead, forumRead }) {
  const observer0=await snapshot()
  const s0=await snapshot()
  const observerOnly=increments(observer0,s0)
  const quiet=observerOnly!==null && Object.values(observerOnly).every(delta=>delta===0)
  const directHistory=await preparedRead()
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
  const preparedCounters={
    direct: (prepared?.['prepared:not-applicable:notifications'] ?? 0)>0,
    notifications: (notifications?.['prepared:not-applicable:notifications'] ?? 0)>0,
    forum: (forum?.['prepared:not-applicable:forum'] ?? 0)>0,
  }
  return {phase:'qa-digest-coverage', observerOnly, quiet, directHistory, prepared, notifications, forum, checks, preparedCounters,
    preparedCovered:quiet && Number.isSafeInteger(directHistory) && directHistory>0 && Object.values(preparedCounters).every(Boolean),
    covered:quiet && Object.values(checks).every(Boolean)}
}

export async function directHistoryControl({ env, db }) {
  assertDisposable(env)
  // An application/fixture connection (not the observer pool), pinned so the
  // before marker and the executed query are on the same MySQL session.
  return db.$transaction(async tx=>{
    let marker=null
    try {
      const enabled=await tx.$queryRaw`SELECT ENABLED FROM performance_schema.setup_consumers WHERE NAME='events_statements_history'`
      if (enabled[0]?.ENABLED==='YES') {
        const rows=await tx.$queryRaw`SELECT t.THREAD_ID AS threadId, COALESCE(MAX(h.EVENT_ID),0) AS beforeId
          FROM performance_schema.threads t LEFT JOIN performance_schema.events_statements_history h ON h.THREAD_ID=t.THREAD_ID
          WHERE t.PROCESSLIST_ID=CONNECTION_ID() GROUP BY t.THREAD_ID`
        marker=rows[0]??null
      }
    } catch { /* Consumer disabled or inaccessible is not a zero event count. */ }
    await tx.$queryRaw`SELECT COUNT(*) FROM SystemNotification`
    if (!marker) return null
    try {
      const rows=await tx.$queryRaw`SELECT COUNT(*) AS hits FROM performance_schema.events_statements_history
        WHERE THREAD_ID=${marker.threadId} AND EVENT_ID > ${marker.beforeId}
          AND MYSQL_ERRNO=0 AND LOWER(SQL_TEXT) LIKE '%systemnotification%'
          AND LOWER(SQL_TEXT) NOT LIKE '%performance_schema.%'`
      const hits=Number(rows[0]?.hits)
      return Number.isSafeInteger(hits)&&hits>=0?hits:null
    } catch { return null }
  })
}

export async function safeCoverage({ env, db }) {
  assertDisposable(env)
  try {
    const rs=await db.$queryRaw`
      SELECT source, scope, family, SUM(requests) AS requests FROM (
        SELECT 'digest' AS source,
          CASE WHEN SCHEMA_NAME = 'redemption_packet_load_qa' THEN 'fixture'
               WHEN SCHEMA_NAME IS NULL THEN 'null-schema' ELSE 'other-schema' END AS scope,
          CASE WHEN LOWER(DIGEST_TEXT) LIKE '%systemnotification%' THEN 'notifications'
               WHEN LOWER(DIGEST_TEXT) LIKE '%\`post\`%' OR LOWER(DIGEST_TEXT) LIKE '%\`board\`%' THEN 'forum' END AS family,
          COUNT_STAR AS requests FROM performance_schema.events_statements_summary_by_digest
          WHERE LOWER(DIGEST_TEXT) NOT LIKE '%performance_schema%'
        UNION ALL
        SELECT 'prepared' AS source,'not-applicable' AS scope,
          CASE WHEN LOWER(SQL_TEXT) LIKE '%systemnotification%' THEN 'notifications'
               WHEN LOWER(SQL_TEXT) LIKE '%\`post\`%' OR LOWER(SQL_TEXT) LIKE '%\`board\`%' THEN 'forum' END AS family,
          COUNT_EXECUTE AS requests FROM performance_schema.prepared_statements_instances
          WHERE OWNER_THREAD_ID <> (
            SELECT THREAD_ID FROM performance_schema.threads WHERE PROCESSLIST_ID = CONNECTION_ID()
          ) AND LOWER(SQL_TEXT) NOT LIKE '%performance_schema.%'
      ) AS statement_families
      WHERE family IS NOT NULL
      GROUP BY source,scope,family
    `
    return normalizeCoverage(rs)
  } catch { return null }
}
