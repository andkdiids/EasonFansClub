export type WebVideoCosConfig = {bucket: string; region: string; secretId: string; secretKey: string; token?: string}

const field = (env: Readonly<Record<string, string | undefined>>, name: string) => env[name]?.trim() || ''

export function resolveWebVideoCosConfig(env: Readonly<Record<string, string | undefined>>, allowExisting = true): WebVideoCosConfig | null {
  const names = ['BUCKET', 'REGION', 'SECRET_ID', 'SECRET_KEY', 'TOKEN'] as const
  const dedicated = names.map(name => field(env, 'WEB_POST_VIDEO_COS_' + name))
  const useDedicated = dedicated.some(Boolean)
  if (!useDedicated && !allowExisting) return null
  const [bucket, region, secretId, secretKey, token] = useDedicated ? dedicated : [
    ...names.slice(0, 4).map(name => field(env, 'TENCENT_COS_' + name) || field(env, 'COS_' + name)),
    field(env, 'TENCENT_COS_SESSION_TOKEN') || field(env, 'COS_SESSION_TOKEN'),
  ]
  if (!bucket || !region || !secretId || !secretKey) return null
  return {bucket, region, secretId, secretKey, ...(token ? {token} : {})}
}
