import { createReadStream } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { get } from 'node:https'
import type { IncomingMessage } from 'node:http'
import COS from 'cos-nodejs-sdk-v5'
import { requestBadgeGifGrant, type BadgeGifRole } from './badge-gif-grant'
import { BADGE_GIF_DISPLAY_LIMIT_BYTES } from './gif-display-verification'

const rawKey = /^badge-gif\/raw\/[0-9a-f-]{36}\/original\.gif$/
const readyKey = /^badge-gif\/ready\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/display\.gif$/
const sourceLimitBytes = 128 * 1024 * 1024
export const BADGE_GIF_MAX_SOURCE_BYTES = sourceLimitBytes
export const BADGE_GIF_SIGNED_DETAIL_SECONDS = 60

const bucket = 'ecfc-assets-1306412725'
const region = 'ap-guangzhou'
const host = bucket + '.cos.' + region + '.myqcloud.com'

function createBadgeGifPrivateStorage(role: BadgeGifRole) {
  async function getClient() {
    const grant = await requestBadgeGifGrant(role)
    return {
      client: new COS({ SecretId: grant.secretId, SecretKey: grant.secretKey,
        SecurityToken: grant.token, Timeout: 15_000 }),
      expiry: grant.expiresAt,
    }
  }
  const key = (Key: string) => ({ Bucket: bucket, Region: region, Key })

  async function sign(objectKey: string, expires: number) {
    const { client, expiry } = await getClient()
    const ttl = Math.min(expires, expiry - Math.floor(Date.now() / 1000) - 10)
    if (ttl < 1) throw new Error('BADGE_GIF_STORAGE_AUTH_UNAVAILABLE')
    const url = new URL(await new Promise<string>((resolve, reject) => client.getObjectUrl({
      ...key(objectKey), Sign: true, Method: 'GET', Protocol: 'https:', Expires: ttl,
    }, (error, data) => error ? reject(new Error('BADGE_GIF_READ_SIGN_FAILED')) : resolve(data.Url))))
    if (url.protocol !== 'https:' || url.host !== host || url.pathname !== '/' + objectKey ||
        url.username || url.password || url.hash || !url.searchParams.get('q-signature') || !url.searchParams.get('x-cos-security-token')) throw new Error('BADGE_GIF_SIGNED_LOCATION_INVALID')
    return url
  }

  async function put(objectKey: string, path: string, bytes: number, cap: number) {
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > cap) throw new Error('BADGE_GIF_STORAGE_SIZE')
    const stat = await lstat(path)
    if (!stat.isFile() || stat.size !== bytes) throw new Error('BADGE_GIF_STORAGE_SIZE')
    const { client } = await getClient()
    const body = createReadStream(path)
    try {
      await new Promise<void>((resolve, reject) => {
        body.once('error', reject)
        client.putObject({ ...key(objectKey), Body: body, ContentLength: bytes, ContentType: 'image/gif',
          ACL: 'private', CacheControl: 'private, max-age=0, no-store' }, error => error ?
          reject(new Error('BADGE_GIF_PRIVATE_WRITE_FAILED')) : resolve())
      })
    } finally {
      body.destroy()
    }
  }

  return {
    storeSource(objectKey: string, path: string, bytes: number) {
      if (!rawKey.test(objectKey)) throw new Error('BADGE_GIF_FOLDER_MISMATCH')
      return put(objectKey, path, bytes, sourceLimitBytes)
    },
    storeDisplay(objectKey: string, path: string, bytes: number) {
      if (!readyKey.test(objectKey)) throw new Error('BADGE_GIF_FOLDER_MISMATCH')
      return put(objectKey, path, bytes, BADGE_GIF_DISPLAY_LIMIT_BYTES - 1)
    },
    async openSource(objectKey: string, expectedBytes: number, signal: AbortSignal) {
      if (!rawKey.test(objectKey) || !Number.isSafeInteger(expectedBytes) || expectedBytes <= 0 ||
          expectedBytes > sourceLimitBytes) throw new Error('BADGE_GIF_FOLDER_MISMATCH')
      const url = await sign(objectKey, 60)
      return new Promise<IncomingMessage>((resolve, reject) => {
        const req = get(url, { signal, headers: { 'accept-encoding': 'identity' } }, response => {
          if (response.statusCode !== 200 || response.headers['content-length'] !== String(expectedBytes) ||
              (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity')) {
            response.destroy()
            return reject(new Error('BADGE_GIF_SOURCE_READ_INCOMPLETE'))
          }
          resolve(response)
        })
        req.once('error', () => reject(new Error('BADGE_GIF_SOURCE_READ_FAILED')))
      })
    },
    async signDisplay(objectKey: string) {
      if (!readyKey.test(objectKey)) throw new Error('BADGE_GIF_FOLDER_MISMATCH')
      return (await sign(objectKey, BADGE_GIF_SIGNED_DETAIL_SECONDS)).href
    },
  }
}

export function createBadgeGifWebStorage() {
  const { storeSource, signDisplay } = createBadgeGifPrivateStorage('web')
  return { storeSource, signDisplay }
}

export function createBadgeGifWorkerStorage() {
  const { storeDisplay, openSource } = createBadgeGifPrivateStorage('worker')
  return { storeDisplay, openSource }
}
