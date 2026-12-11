import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { isShunPackRuntimeReady } from './shun-pack-runtime-state'

function readRegularFile(path: string, limit = 128): string {
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.size > limit) return ''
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

/** Inspect only; it does not issue permits, enable entry, or modify shared state. */
export function hasShunPackLaunchPermit(releaseDirectory: string, deploySha: string): boolean {
  try {
    const release = realpathSync(releaseDirectory)
    if (!hasShunPackServiceAttestation(release, deploySha)) return false
    const releases = dirname(release)
    if (basename(releases) !== 'releases') return false
    const app = dirname(releases)
    const current = join(app, 'current')
    if (!lstatSync(current).isSymbolicLink() || realpathSync(current) !== release) return false
    if (readRegularFile(join(release, '.deployed-sha')) !== deploySha + '\n') return false
    const shared = join(app, 'shared')
    if (!lstatSync(shared).isDirectory() || realpathSync(shared) !== shared) return false
    const floor = readRegularFile(join(shared, '.shun-rollback-floor-v1'), 4096).split('\n')
    if (floor.shift() !== 'ECFC_SHUN_ESCROW_FLOOR_V1' || floor.pop() !== '' ||
      floor.length < 2 || floor.length > 64 || new Set(floor).size !== floor.length ||
      !floor.every(sha => /^[a-f0-9]{40}$/.test(sha)) || !floor.includes(deploySha)) return false
    return readRegularFile(join(shared, '.shun-pack-launch-v1')) === 'shun-pack-launch-v1 ' + deploySha + '\n'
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

// Open/closed is the existing SiteSetting, not a per-release permit. Require
// the existing settlement-compatible deployment floor and certificate, but
// allow both qualified Web/Worker versions during a normal rolling update.
export function hasShunPackCompatibleRuntime(releaseDirectory: string, deploySha: string): boolean {
  try {
    const release = realpathSync(releaseDirectory)
    if (!hasShunPackServiceAttestation(release, deploySha)) return false
    const releases = dirname(release)
    if (basename(releases) !== 'releases' || readRegularFile(join(release, '.deployed-sha')) !== deploySha + '\n') return false
    const shared = join(dirname(releases), 'shared')
    if (!lstatSync(shared).isDirectory() || realpathSync(shared) !== shared) return false
    const floor = readRegularFile(join(shared, '.shun-rollback-floor-v1'), 4096).split('\n')
    return floor.shift() === 'ECFC_SHUN_ESCROW_FLOOR_V1' && floor.pop() === '' &&
      floor.length >= 2 && floor.length <= 64 && new Set(floor).size === floor.length &&
      floor.every(sha => /^[a-f0-9]{40}$/.test(sha)) && floor.includes(deploySha)
  } catch {
    return false
  }
}
