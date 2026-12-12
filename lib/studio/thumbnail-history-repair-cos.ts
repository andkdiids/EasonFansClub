import { createHash } from 'node:crypto'
import COS from 'cos-nodejs-sdk-v5'
import { readCosEnv } from '../tencent-cos'
import { MAX_THUMBNAIL_BYTES, sha256 } from './thumbnail-core'
import { classifyStudioRepairVersioning, type StudioRepairVersioning } from './thumbnail-history-repair-preflight'
import type { StudioRepairStorage } from './thumbnail-history-repair'

const KEY = /^studio-private-thumbnails\/v1\/[A-Za-z0-9_-]{1,191}\/[A-Za-z0-9_-]{1,191}\/([a-f0-9]{64})\.webp$/

export function createVerifiedStudioRepairStorage(deps: {
  checkNeverVersioned: () => Promise<boolean>;
  putPrivateIfAbsent: (key: string, bytes: Buffer) => Promise<'created' | 'exists'>;
  readExistingPrivate: (key: string, limit: number) => Promise<Buffer>;
}): StudioRepairStorage {
  return {
    ensurePrivateDerivative: async ({ key, bytes, digest }) => {
      if (KEY.exec(key)?.[1] !== digest || bytes.length < 1 || bytes.length > MAX_THUMBNAIL_BYTES || sha256(bytes) !== digest) {
        throw new Error('Invalid Studio repair derivative')
      }
      if (!await deps.checkNeverVersioned()) throw new Error('Studio COS create-only not verified')
      const result = await deps.putPrivateIfAbsent(key, bytes)
      if (result === 'created') return
      if (result !== 'exists') throw new Error('Unknown Studio COS write result')
      const actual = await deps.readExistingPrivate(key, bytes.length)
      if (actual.length !== bytes.length || sha256(actual) !== digest) throw new Error('Existing Studio derivative mismatch')
    },
  }
}

/** Existing private app COS identity, no permission grant or fallback. The handler is
 * disabled until an unsigned COS/CDN-denial canary and exact provider policy are proven. */
function studioRepairCosClient() {
  const Bucket = readCosEnv('TENCENT_COS_BUCKET', 'COS_BUCKET')
  const Region = readCosEnv('TENCENT_COS_REGION', 'COS_REGION')
  const SecretId = readCosEnv('TENCENT_COS_SECRET_ID', 'COS_SECRET_ID')
  const SecretKey = readCosEnv('TENCENT_COS_SECRET_KEY', 'COS_SECRET_KEY')
  const SecurityToken = readCosEnv('TENCENT_COS_SESSION_TOKEN', 'COS_SESSION_TOKEN')
  if (!SecretId || !SecretKey || !/^[a-z0-9-]+-\d+$/.test(Bucket) || !/^[a-z0-9-]+$/.test(Region)) throw new Error('Studio COS config unavailable')
  const cos = new COS({ SecretId, SecretKey, ...(SecurityToken ? { SecurityToken } : {}), Timeout: 3000, FollowRedirect: false })
  return { cos, Bucket, Region }
}

async function readVersioning(cos: COS, Bucket: string, Region: string): Promise<StudioRepairVersioning> {
  return classifyStudioRepairVersioning(await cos.getBucketVersioning({ Bucket, Region }))
}

/** Metadata only: same verified configuration and SDK method as the repair write guard. */
export async function probeStudioRepairCosVersioning(): Promise<StudioRepairVersioning> {
  const { cos, Bucket, Region } = studioRepairCosClient()
  return readVersioning(cos, Bucket, Region)
}

export function createStudioRepairCosStorage(): StudioRepairStorage {
  const { cos, Bucket, Region } = studioRepairCosClient()
  return createVerifiedStudioRepairStorage({
    checkNeverVersioned: async () => await readVersioning(cos, Bucket, Region) === 'never-versioned',
    putPrivateIfAbsent: async (Key, Body) => {
      try {
        const result = await cos.putObject({
          Bucket, Region, Key, Body, ContentLength: Body.length, ContentType: 'image/webp', ACL: 'private',
          CacheControl: 'private, no-store',
          Headers: { 'x-cos-forbid-overwrite': 'true', 'Content-MD5': createHash('md5').update(Body).digest('base64') },
        })
        if (result.statusCode !== 200) throw new Error('Studio COS create not confirmed')
        return 'created'
      } catch (error) {
        const details = error as { statusCode?: number; code?: string; error?: { Code?: string } }
        if (details?.statusCode === 409 && (details.code || details.error?.Code) === 'FileAlreadyExists') return 'exists'
        throw error
      }
    },
    readExistingPrivate: async (Key, limit) => {
      const acl = await cos.getObjectAcl({ Bucket, Region, Key })
      if (acl.statusCode !== 200 || acl.ACL !== 'private' || acl.GrantRead) throw new Error('Existing Studio derivative not private')
      const signed = await cos.getObjectUrl({ Bucket, Region, Key, Sign: true, Expires: 30, Protocol: 'https:' })
      const url = new URL(signed)
      if (url.protocol !== 'https:' || url.hostname !== Bucket + '.cos.' + Region + '.myqcloud.com' || url.port || url.username || url.password) {
        throw new Error('Studio COS signed host mismatch')
      }
      const read = await fetch(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(3000) })
      if (!read.ok || !read.body || read.headers.get('content-length') !== String(limit)) {
        await read.body?.cancel()
        throw new Error('Studio COS signed length mismatch')
      }
      const stream = read.body.getReader(), bytes = Buffer.alloc(limit)
      let written = 0
      try {
        for (;;) {
          const result = await stream.read()
          if (result.done) break
          if (result.value.length + written > limit) throw new Error('Studio COS body limit exceeded')
          bytes.set(result.value, written)
          written += result.value.length
        }
      } finally { await stream.cancel().catch(() => {}); stream.releaseLock() }
      if (written !== limit) throw new Error('Studio COS body length mismatch')
      return bytes
    },
  })
}
