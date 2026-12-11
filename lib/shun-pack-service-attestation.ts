import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { isShunPackRuntimeReady } from './shun-pack-runtime-state'

function readRegularFile(path: string): string {
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.size > 128) return ''
  return readFileSync(path, 'utf8')
}

/** Validate evidence belonging to the actual running release, never shared config. */
export function hasShunPackServiceAttestation(releaseDirectory: string, deploySha: string): boolean {
  if (!/^[a-f0-9]{40}$/.test(deploySha)) return false
  try {
    const release = realpathSync(releaseDirectory)
    const source = join(release, 'scripts')
    if (!lstatSync(source).isDirectory()) return false
    return readRegularFile(join(source, 'shun-pack-dark.version')) === 'shun-pack-dark-v1\n'
      && readRegularFile(join(release, '.shun-pack-servicing')) === 'shun-pack-servicing-v1 ' + deploySha + '\n'
  } catch {
    return false
  }
}

/** Capability for servicing existing records only. No entry or purchase uses this. */
export function canServiceExistingShunPack() {
  if (process.env.NODE_ENV !== 'production') return isShunPackRuntimeReady()
  const sha = process.env.DEPLOY_SHA
  return typeof sha === 'string' &&
    hasShunPackServiceAttestation(process.cwd(), sha)
}
