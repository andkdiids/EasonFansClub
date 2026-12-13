import { getVideoPartSize, type VideoPartPlan } from './web-post-video-parts'

type PrivateVideoLocation = Readonly<{ bucket: string; region: string }>
type ReservedUpload = Readonly<{ objectKey: string; uploadId: string; expiresAtMs: number; state: 'UPLOADING'; plan: VideoPartPlan }>
type SignInput = Readonly<{
  Bucket: string; Region: string; Key: string; Sign: true; Protocol: 'https:'; Method: 'PUT'; Expires: number;
  Headers: { 'content-length': number }; Query: { partNumber: number; uploadId: string };
}>

/** Caller must retrieve an active, authenticated owner's reservation from the database.
 * A browser never provides objectKey, uploadId, location, or a signed content length. */
export async function buildVideoPartPermit(location: PrivateVideoLocation, upload: ReservedUpload, number: number, now: number, sign: (params: SignInput) => Promise<string>) {
  if (upload.state !== 'UPLOADING' || !/^web-post-video\/raw\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(upload.objectKey)
      || !upload.uploadId || upload.uploadId.length > 512 || !Number.isSafeInteger(now)
      || !Number.isSafeInteger(upload.expiresAtMs) || !/^[a-z0-9-]+-\d+$/.test(location.bucket)
      || !/^[a-z0-9-]+$/.test(location.region)) throw new Error('invalid_video_reservation')
  const remaining = Math.floor((upload.expiresAtMs - now) / 1000)
  if (remaining < 10) throw new Error('expired_video_reservation')
  const expires = Math.min(120, remaining)
  const size = getVideoPartSize(upload.plan, number)
  const signedUrl = await sign({
    Bucket: location.bucket, Region: location.region, Key: upload.objectKey,
    Sign: true, Protocol: 'https:', Method: 'PUT', Expires: expires,
    Headers: { 'content-length': size }, Query: { partNumber: number, uploadId: upload.uploadId },
  })
  const url = new URL(signedUrl)
  const params = url.searchParams
  const headers = params.get('q-header-list')?.split(';') ?? []
  const queries = params.get('q-url-param-list')?.split(';') ?? []
  if (url.protocol !== 'https:' || url.host !== location.bucket + '.cos.' + location.region + '.myqcloud.com'
      || url.pathname !== '/' + upload.objectKey || url.username || url.password || url.hash
      || params.getAll('partNumber').length !== 1 || params.get('partNumber') !== String(number)
      || params.getAll('uploadId').length !== 1 || params.get('uploadId') !== upload.uploadId
      || !headers.includes('content-length') || !queries.includes('partnumber') || !queries.includes('uploadid')
      || !params.get('q-signature')) throw new Error('invalid_video_storage_signature')
  return { method: 'PUT' as const, url: signedUrl, bytes: size, expiresAtMs: now + expires * 1_000 }
}