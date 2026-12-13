import { accessSync, constants, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'

type ProbeEnv = Readonly<Record<string, string | undefined>>

function executable(path: unknown): path is string {
  if (typeof path !== 'string' || !isAbsolute(path)) return false
  try {
    if (!statSync(path).isFile()) return false
    accessSync(path, constants.X_OK)
    return true
  } catch { return false }
}

function resolvePackagedProbe(): unknown {
  // Use a literal, server-external dependency so Next and plain Node load the same package.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const packaged = require('@ffprobe-installer/ffprobe') as { path?: unknown }
  return packaged.path
}

export function resolveWebPostVideoProbe(env: ProbeEnv, bundled: () => unknown = resolvePackagedProbe): string | null {
  // Keep an explicit disable override and do not hide a broken explicit path.
  if (env.WEB_POST_VIDEO_PROCESSOR_READY !== undefined && env.WEB_POST_VIDEO_PROCESSOR_READY !== '1') return null
  if (env.WEB_POST_VIDEO_FFPROBE_PATH !== undefined) {
    return executable(env.WEB_POST_VIDEO_FFPROBE_PATH) ? env.WEB_POST_VIDEO_FFPROBE_PATH : null
  }
  try {
    const binary = bundled()
    return executable(binary) ? binary : null
  } catch { return null }
}

let processProbe: string | null | undefined
export function getWebPostVideoProbe(): string | null {
  if (processProbe === undefined) processProbe = resolveWebPostVideoProbe(process.env)
  return processProbe
}
