import COS from 'cos-nodejs-sdk-v5'
import type { buildVideoPartPermit } from './web-post-video-part-permit'
import type { ListedVideoPart } from './web-post-video-parts'

const RAW_KEY = /^web-post-video\/raw\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
type SiteStorageConfig = {bucket: string; region: string; secretId: string; secretKey: string; token?: string}
type SignPart = Parameters<typeof buildVideoPartPermit>[4]

export function makePrivatePostVideoStorage(config: SiteStorageConfig) {
  if (!/^[a-z0-9-]+-\d+$/.test(config.bucket) || !/^[a-z0-9-]+$/.test(config.region)
      || !config.secretId || !config.secretKey) throw new Error('video_storage_unavailable')
  const cos = new COS({SecretId: config.secretId, SecretKey: config.secretKey,
    ...(config.token ? {SecurityToken: config.token} : {}), Timeout: 10_000})
  const location = {bucket: config.bucket, region: config.region}
  function key(rawKey: string) {
    if (!RAW_KEY.test(rawKey)) throw new Error('invalid_video_storage_key')
    return {Bucket: location.bucket, Region: location.region, Key: rawKey}
  }
  const sign: SignPart = async (params) => {
    if (params.Bucket !== location.bucket || params.Region !== location.region) throw new Error('video_storage_location_mismatch')
    key(params.Key)
    return new Promise((resolve, reject) => cos.getObjectUrl(params, (error, data) => error ? reject(error) : resolve(data.Url)))
  }
  return {
    location, sign,
    async initializePrivate(rawKey: string) {
      return new Promise<string>((resolve, reject) => cos.multipartInit({...key(rawKey), ACL: 'private',
        CacheControl: 'private, no-store', ContentType: 'application/octet-stream'}, (error, data) =>
        error ? reject(error) : resolve(data.UploadId)))
    },
    async abort(rawKey: string, UploadId: string) {
      return new Promise<void>((resolve, reject) => cos.multipartAbort({...key(rawKey), UploadId}, (error) =>
        error && error.code !== 'NoSuchUpload' ? reject(error) : resolve()))
    },
    async listParts(rawKey: string, UploadId: string) {
      const parts: ListedVideoPart[] = []
      let marker = 0
      for (let page = 0; page < 8; page += 1) {
        const data = await new Promise<COS.MultipartListPartResult>((resolve, reject) =>
          cos.multipartListPart({...key(rawKey), UploadId, MaxParts: 200, PartNumberMarker: String(marker)}, (error, response) =>
            error ? reject(error) : resolve(response)))
        for (const p of data.Part ?? []) parts.push({partNumber: Number(p.PartNumber), size: Number(p.Size), etag: p.ETag})
        if (parts.length > 1_000) throw new Error('too_many_video_parts')
        if (String(data.IsTruncated) === 'false') return parts
        const next = Number(data.NextPartNumberMarker)
        if (String(data.IsTruncated) !== 'true' || !Number.isSafeInteger(next) || next <= marker) throw new Error('invalid_video_part_cursor')
        marker = next
      }
      throw new Error('too_many_video_part_pages')
    },
    async complete(rawKey: string, UploadId: string, parts: {PartNumber: number; ETag: string}[]) {
      return new Promise<void>((resolve, reject) => cos.multipartComplete({...key(rawKey), UploadId, Parts: parts},
        (error) => error ? reject(error) : resolve()))
    },
    async verifiedSize(rawKey: string) {
      return new Promise<number | null>((resolve, reject) => cos.headObject(key(rawKey), (error, data) => {
        if (error) {
          if (error.statusCode === 404) return resolve(null)
          return reject(error)
        }
        const bytes = Number(data.headers?.['content-length'])
        if (!Number.isSafeInteger(bytes) || bytes <= 0) return reject(new Error('invalid_video_storage_size'))
        resolve(bytes)
      }))
    },
  }
}

// Require an explicitly configured private location; never fall back to the public image bucket.
export function getPrivatePostVideoStorage() {
  const {WEB_POST_VIDEO_COS_BUCKET, WEB_POST_VIDEO_COS_REGION, WEB_POST_VIDEO_COS_SECRET_ID, WEB_POST_VIDEO_COS_SECRET_KEY, WEB_POST_VIDEO_COS_TOKEN} = process.env
  if (!WEB_POST_VIDEO_COS_BUCKET || !WEB_POST_VIDEO_COS_REGION || !WEB_POST_VIDEO_COS_SECRET_ID || !WEB_POST_VIDEO_COS_SECRET_KEY) return null
  return makePrivatePostVideoStorage({bucket: WEB_POST_VIDEO_COS_BUCKET, region: WEB_POST_VIDEO_COS_REGION, secretId: WEB_POST_VIDEO_COS_SECRET_ID, secretKey: WEB_POST_VIDEO_COS_SECRET_KEY, token: WEB_POST_VIDEO_COS_TOKEN})
}