import COS from 'cos-nodejs-sdk-v5'

type CosConfig = {
  secretId: string
  secretKey: string
  sessionToken?: string
  bucket: string
  region: string
}

let cachedConfig: CosConfig | null = null
let cachedClient: COS | null = null

// 支持 TENCENT_COS_*（主）与 COS_*（兼容）两组环境变量名
export function readCosEnv(...names: string[]) {
  for (const name of names) {
    const value = process.env[name]?.trim()
    if (value) return value
  }
  return ''
}

// 返回缺失的配置项名称列表；为空表示配置完整
export function missingCosConfig() {
  const missing: string[] = []
  if (!readCosEnv('TENCENT_COS_SECRET_ID', 'COS_SECRET_ID')) missing.push('TENCENT_COS_SECRET_ID')
  if (!readCosEnv('TENCENT_COS_SECRET_KEY', 'COS_SECRET_KEY')) missing.push('TENCENT_COS_SECRET_KEY')
  if (!readCosEnv('TENCENT_COS_BUCKET', 'COS_BUCKET')) missing.push('TENCENT_COS_BUCKET')
  if (!readCosEnv('TENCENT_COS_REGION', 'COS_REGION')) missing.push('TENCENT_COS_REGION')
  return missing
}

function getCosClient() {
  if (cachedClient && cachedConfig) return { cos: cachedClient, config: cachedConfig }

  const missing = missingCosConfig()
  if (missing.length) {
    throw new Error(`腾讯云 COS 配置缺失：${missing.join('、')}`)
  }

  const config: CosConfig = {
    secretId: readCosEnv('TENCENT_COS_SECRET_ID', 'COS_SECRET_ID'),
    secretKey: readCosEnv('TENCENT_COS_SECRET_KEY', 'COS_SECRET_KEY'),
    sessionToken: readCosEnv('TENCENT_COS_SESSION_TOKEN', 'COS_SESSION_TOKEN') || undefined,
    bucket: readCosEnv('TENCENT_COS_BUCKET', 'COS_BUCKET'),
    region: readCosEnv('TENCENT_COS_REGION', 'COS_REGION'),
  }

  cachedConfig = config
  cachedClient = new COS({
    SecretId: config.secretId,
    SecretKey: config.secretKey,
    ...(config.sessionToken ? { SecurityToken: config.sessionToken } : {}),
  })
  return { cos: cachedClient, config }
}

// 提取 COS SDK 错误中的可读信息，避免静默失败
export function isCosAclPermissionError(error: unknown) {
  if (!error || typeof error !== 'object') return false
  const details = error as { statusCode?: number | string }
  return Number(details.statusCode) === 403
}

export async function putCosObjectWithAclFallback(
  cos: COS,
  params: Parameters<COS['putObject']>[0],
) {
  try {
    await cos.putObject(params)
  } catch (error) {
    if (params.ACL !== 'public-read' || !isCosAclPermissionError(error)) throw error

    const paramsWithoutAcl = { ...params }
    delete paramsWithoutAcl.ACL
    console.warn('[cos.upload] public-read ACL denied; retrying with bucket permissions', {
      bucket: params.Bucket,
      region: params.Region,
      key: params.Key,
      statusCode: 403,
    })
    await cos.putObject(paramsWithoutAcl)
  }
}

export function describeCosError(error: unknown) {
  if (!error || typeof error !== 'object') return String(error || '未知错误')
  const err = error as { code?: string; message?: string; statusCode?: number; error?: { Code?: string; Message?: string } }
  const parts = [
    err.error?.Code || err.code,
    err.error?.Message || err.message,
    err.statusCode ? `HTTP ${err.statusCode}` : '',
  ].filter(Boolean)
  return parts.join('：') || '未知错误'
}

export async function uploadToCos(params: {
  key: string
  body: Buffer | Uint8Array
  contentType?: string
}) {
  const { key, body, contentType } = params
  const { cos, config } = getCosClient()

  await putCosObjectWithAclFallback(cos, {
    Bucket: config.bucket,
    Region: config.region,
    Key: key,
    Body: Buffer.from(body),
    ContentType: contentType,
    // The ACL is retained when the credential has object-ACL permission.
    // If it does not, putCosObjectWithAclFallback retries using bucket policy.
    ACL: 'public-read',
    CacheControl: 'public, max-age=31536000, immutable',
  })
  return getCosUrl(key)
}

/** Upload an already validated regular spool file; the retry creates a fresh stream. */
export async function uploadFrameEffectPngFileToCos(key: string, path: string, bytes: number) {
  const { createReadStream } = await import('node:fs')
  const { lstat } = await import('node:fs/promises')
  const file = await lstat(path)
  if (!file.isFile() || file.size !== bytes) throw new Error('Invalid PNG spool file')
  const { cos, config } = getCosClient()
  const upload = async (acl: boolean) => {
    const stream = createReadStream(path)
    try {
      await new Promise<void>((resolve, reject) => {
        stream.once('error', reject)
        cos.putObject({
          Bucket: config.bucket, Region: config.region, Key: key,
          Body: stream, ContentLength: bytes, ContentType: 'image/png',
          CacheControl: 'public, max-age=31536000, immutable',
          ...(acl ? { ACL: 'public-read' } : {}),
        }, error => error ? reject(error) : resolve())
      })
    } finally {
      stream.destroy()
    }
  }
  try {
    await upload(true)
  } catch (error) {
    if (!isCosAclPermissionError(error)) throw error
    await upload(false)
  }
  return getCosUrl(key)
}

export async function deleteFromCos(key: string) {
  const { cos, config } = getCosClient()

  return new Promise<void>((resolve, reject) => {
    cos.deleteObject(
      {
        Bucket: config.bucket,
        Region: config.region,
        Key: key,
      },
      (err) => {
        if (err) {
          reject(err)
          return
        }

        resolve()
      },
    )
  })
}

export function getCosUrl(key: string) {
  const { config } = getCosClient()
  return `https://${config.bucket}.cos.${config.region}.myqcloud.com/${key}`
}

/** Create a short-lived HTTPS object URL for an authorized preview response only. */
export function getSignedCosObjectUrl(key: string, expiresSeconds = 180) {
  const normalizedKey = key.trim().replace(/^\/+/, '')
  if (!normalizedKey || normalizedKey.includes('..')) throw new Error('COS_OBJECT_KEY_INVALID')
  const { cos, config } = getCosClient()
  const expires = Math.max(30, Math.min(300, Math.floor(expiresSeconds)))
  return cos.getObjectUrl({
    Bucket: config.bucket,
    Region: config.region,
    Key: normalizedKey,
    Sign: true,
    Expires: expires,
    Protocol: 'https:',
  })
}

/** Read one server-selected object for a controlled download endpoint. */
export async function getCosObject(key: string, timeoutMs = 30_000) {
  const normalizedKey = key.trim().replace(/^\/+/, '')
  if (!normalizedKey || normalizedKey.includes('..')) throw new Error('COS_OBJECT_KEY_INVALID')
  const { cos, config } = getCosClient()
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      new Promise<Buffer>((resolve, reject) => {
        cos.getObject({ Bucket: config.bucket, Region: config.region, Key: normalizedKey }, (error, data) => {
          if (error) {
            reject(error)
            return
          }
          if (!data?.Body) {
            reject(new Error('COS_OBJECT_EMPTY'))
            return
          }
          resolve(Buffer.isBuffer(data.Body) ? data.Body : Buffer.from(data.Body as string))
        })
      }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('COS_GET_TIMEOUT')), timeoutMs)
      }),
    ])
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

function isCosNotFoundError(error: unknown) {
  if (!error || typeof error !== 'object') return false
  const details = error as { code?: string; statusCode?: number | string; error?: { Code?: string } }
  const code = String(details.code || details.error?.Code || '').toLowerCase()
  return Number(details.statusCode) === 404 || code === 'nosuchkey' || code === 'notfound' || code === 'nosuchobject'
}

/** Read-only existence check using the same cached COS client/config as uploads. */
export async function headCosObject(key: string, timeoutMs = 5000) {
  const normalizedKey = key.trim().replace(/^\/+/, '')
  if (!normalizedKey || normalizedKey.includes('..')) throw new Error('COS_OBJECT_KEY_INVALID')
  const { cos, config } = getCosClient()
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      new Promise<boolean>((resolve, reject) => {
        cos.headObject({ Bucket: config.bucket, Region: config.region, Key: normalizedKey }, (error) => {
          if (!error) {
            resolve(true)
            return
          }
          if (isCosNotFoundError(error)) {
            resolve(false)
            return
          }
          reject(error)
        })
      }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('COS_HEAD_TIMEOUT')), timeoutMs)
      }),
    ])
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}
