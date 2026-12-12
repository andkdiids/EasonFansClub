import { parseStudioThumbnailSampleDate } from './thumbnail-history-sample'

export function readStudioAuditCommand(args: string[], env: Readonly<Record<string, string | undefined>>) {
  if (args.length !== 3 || args[0] !== '--dry-run' || !['--coverless-only', '--include-legacy'].includes(args[1])) {
    throw new Error('Expected explicit Studio audit mode')
  }
  const cutoff = parseStudioThumbnailSampleDate([args[0], args[2]])
  const dedicated = env.STUDIO_AUDIT_READ_ONLY_DATABASE_URL
  if (!dedicated) throw new Error('Dedicated SELECT-only account required')
  const db = new URL(dedicated)
  const expected = env.STUDIO_AUDIT_EXPECTED_MYSQL_TARGET
  const target = db.hostname + ':' + (db.port || '3306') + db.pathname
  const targetOverrides = [...db.searchParams.keys()].some(key => ['socket', 'host', 'port', 'database'].includes(key.toLowerCase()))
  if (targetOverrides || db.protocol !== 'mysql:' || !db.username || !db.password || db.pathname.length < 2 || !expected || target !== expected) {
    throw new Error('Unverified maintenance database target')
  }
  if (env.DATABASE_URL && decodeURIComponent(new URL(env.DATABASE_URL).username) === decodeURIComponent(db.username)) {
    throw new Error('Application database account is not allowed')
  }
  db.searchParams.set('connection_limit', '1')
  return { cutoff, connection: db.href, includeLegacy: args[1] === '--include-legacy' }
}

export function readStudioAuditCosCredentials(env: Readonly<Record<string, string | undefined>>) {
  const secretId = env.STUDIO_AUDIT_COS_SECRET_ID?.trim()
  const secretKey = env.STUDIO_AUDIT_COS_SECRET_KEY?.trim()
  const token = env.STUDIO_AUDIT_COS_SESSION_TOKEN?.trim()
  if (!secretId || !secretKey || !token
    || [env.TENCENT_COS_SECRET_ID, env.COS_SECRET_ID].some(id => id?.trim() === secretId)) {
    throw new Error('Dedicated temporary COS metadata credentials required')
  }
  return { secretId, secretKey, token }
}
