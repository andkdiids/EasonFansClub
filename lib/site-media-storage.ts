import { createHash } from 'node:crypto'
import type { MediaUploadObservation } from './media-object-inventory'
import COS from 'cos-nodejs-sdk-v5'
import { putVerifiedCosFile,type VerifiedCosFile } from './verified-cos-file'
import { buildPublicMediaUrl } from '@/lib/media-url'
import { putCosObjectWithAclFallback, readCosEnv } from '@/lib/tencent-cos'

const COS_UPLOAD_TIMEOUT_MS = 120_000

export class SiteMediaStorageError extends Error {
  detail?: string

  constructor(message: string, detail?: string) {
    super(message)
    this.name = 'SiteMediaStorageError'
    this.detail = detail
  }
}

function getConfig() {
  const secretId = readCosEnv('TENCENT_COS_SECRET_ID', 'COS_SECRET_ID')
  const secretKey = readCosEnv('TENCENT_COS_SECRET_KEY', 'COS_SECRET_KEY')
  const sessionToken = readCosEnv('TENCENT_COS_SESSION_TOKEN', 'COS_SESSION_TOKEN')
  const bucket = readCosEnv('TENCENT_COS_BUCKET', 'COS_BUCKET')
  const region = readCosEnv('TENCENT_COS_REGION', 'COS_REGION')
  if (!secretId || !secretKey || !bucket || !region) {
    throw new SiteMediaStorageError('腾讯云 COS 图片存储尚未配置完整')
  }
  return { secretId, secretKey, sessionToken: sessionToken || undefined, bucket, region }
}

export async function uploadSiteImage(params: { key: string; body: Buffer; contentType?: string; observe?: (receipt:MediaUploadObservation)=>void }) {
  const config = getConfig()
  const key = params.key.trim().replace(/^\/+/, '')
  if (!key || key.includes('..')) throw new SiteMediaStorageError('图片对象路径无效')

  const client = new COS({
    SecretId: config.secretId,
    SecretKey: config.secretKey,
    ...(config.sessionToken ? { SecurityToken: config.sessionToken } : {}),
  })
  const contentType = params.contentType?.trim() || 'image/webp'
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      putCosObjectWithAclFallback(client, {
        Bucket: config.bucket,
        Region: config.region,
        Key: key,
        Body: params.body,
        ContentLength: params.body.byteLength,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000, immutable',
        ACL: 'public-read',
      }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('COS_UPLOAD_TIMEOUT')), COS_UPLOAD_TIMEOUT_MS)
      }),
    ])
  } catch (error) {
    const detail = error instanceof Error ? error.message.slice(0, 300) : String(error || 'UNKNOWN_ERROR').slice(0, 300)
    console.error('[site-media.cos]', {
      code: error && typeof error === 'object' && 'code' in error ? error.code : undefined,
      message: detail,
    })
    throw new SiteMediaStorageError(error instanceof Error && error.message === 'COS_UPLOAD_TIMEOUT'
      ? '上传腾讯云 COS 超时，请稍后重试'
      : '图片上传至腾讯云 COS 失败，请稍后重试', detail)
  } finally {
    if (timeout) clearTimeout(timeout)
  }

  if(params.observe)params.observe({backend:'COS',bucket:config.bucket,region:config.region,objectKey:key,
    sha256:createHash('sha256').update(params.body).digest('hex'),bytes:params.body.byteLength,contentType})
  return buildPublicMediaUrl(key)
}

/** Upload an object with an explicit private ACL. Used for form/review images
 * whose visibility is restricted by application-level authorization. */
export async function uploadPrivateSiteImage(params: { key: string; body: Buffer; contentType?: string; timeoutMs?: number; hardTimeout?: boolean }) {
  const config = getConfig()
  const key = params.key.trim().replace(/^\/+/, '')
  if (!key || key.includes('..')) throw new SiteMediaStorageError('图片对象路径无效')
  const client = new COS({
    SecretId: config.secretId,
    SecretKey: config.secretKey,
    ...(config.sessionToken ? { SecurityToken: config.sessionToken } : {}),
    ...(params.hardTimeout?{Timeout:params.timeoutMs??COS_UPLOAD_TIMEOUT_MS}:{}),
  })
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      client.putObject({
        Bucket: config.bucket,
        Region: config.region,
        Key: key,
        Body: params.body,
        ContentLength: params.body.byteLength,
        ContentType: params.contentType?.trim() || 'image/webp',
        CacheControl: 'private, no-store, max-age=0',
        ACL: 'private',
      }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('COS_UPLOAD_TIMEOUT')), params.timeoutMs ?? COS_UPLOAD_TIMEOUT_MS)
      }),
    ])
    return key
  } catch (error) {
    const detail = error instanceof Error ? error.message.slice(0, 300) : String(error || 'UNKNOWN_ERROR').slice(0, 300)
    console.error('[site-media.cos.private]', { code: error && typeof error === 'object' && 'code' in error ? error.code : undefined, message: detail })
    throw new SiteMediaStorageError(error instanceof Error && error.message === 'COS_UPLOAD_TIMEOUT'
      ? '上传腾讯云 COS 超时，请稍后重试'
      : '图片上传至腾讯云 COS 失败，请稍后重试', detail)
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

/** Dedicated source-file form for the original-GIF worker only. No full-file
 * Buffer or extra object is created. Same bucket, key, public cache and ACL. */
export async function uploadVerifiedSiteGif(params:VerifiedCosFile){
  const config=getConfig(),key=params.key.trim().replace(/^\/+/, '')
  if(!key||key.includes('..'))throw new SiteMediaStorageError('Invalid original GIF storage key')
  const client=new COS({SecretId:config.secretId,SecretKey:config.secretKey,...(config.sessionToken?{SecurityToken:config.sessionToken}:{}),Timeout:COS_UPLOAD_TIMEOUT_MS})
  await putVerifiedCosFile(client,{Bucket:config.bucket,Region:config.region,Key:key,ContentType:params.contentType,CacheControl:'public, max-age=31536000, immutable',ACL:'public-read'},params,COS_UPLOAD_TIMEOUT_MS)
  return buildPublicMediaUrl(key)
}
