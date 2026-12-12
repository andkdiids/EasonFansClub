import COS from 'cos-nodejs-sdk-v5'
import { PUBLIC_COS_HOST, getMediaPublicBaseUrl } from '../media-url'
import { readCosEnv } from '../tencent-cos'
import { readStudioAuditCosCredentials } from './thumbnail-history-maintenance-config'
import { createLegacyStudioCoverInspector, type StudioLegacyObjectState } from './thumbnail-history-legacy-cover'

type CosListing = Pick<COS.GetBucketResult, 'Name' | 'Prefix' | 'IsTruncated' | 'Contents' | 'CommonPrefixes'>
const legacyKey = /^studio\/projects\/[A-Za-z0-9_-]{1,191}\/[A-Za-z0-9_-]{1,191}\/[a-f0-9]{24}\.webp$/

export function createStudioCosLegacyObjectReader(
  bucket: string,
  region: string,
  list: (request: COS.GetBucketParams) => Promise<CosListing>,
) {
  return async (key: string): Promise<StudioLegacyObjectState> => {
    if (!legacyKey.test(key)) return 'unknown'
    try {
      const result = await list({ Bucket: bucket, Region: region, Prefix: key, MaxKeys: 1 })
      if (result.Name !== bucket || result.Prefix !== key || !Array.isArray(result.Contents)
        || result.Contents.length > 1 || !Array.isArray(result.CommonPrefixes) || result.CommonPrefixes.length) return 'unknown'
      if (result.Contents[0]?.Key === key) return 'present'
      if (result.IsTruncated !== 'false' || result.Contents.length) return 'unknown'
      return 'missing'
    } catch {
      return 'unknown'
    }
  }
}

/** Maintenance only. A successful signed exact-prefix metadata listing confirms
 * absence; an error (including a bare 404) cannot. Never fetch a stored URL. */
export function createStudioCosLegacyCoverInspector() {
  const bucket = readCosEnv('TENCENT_COS_BUCKET', 'COS_BUCKET')
  const region = readCosEnv('TENCENT_COS_REGION', 'COS_REGION')
  const { secretId, secretKey, token } = readStudioAuditCosCredentials(process.env)
  if (bucket + '.cos.' + region + '.myqcloud.com' !== PUBLIC_COS_HOST
    || getMediaPublicBaseUrl() !== 'https://media.ecfc.fans/media') throw new Error('Unverified Studio legacy COS mapping')
  const client = new COS({ SecretId: secretId, SecretKey: secretKey, Timeout: 5000, SecurityToken: token })
  return createLegacyStudioCoverInspector(
    [getMediaPublicBaseUrl(), 'https://' + PUBLIC_COS_HOST],
    createStudioCosLegacyObjectReader(bucket, region, request => client.getBucket(request)),
  )
}
