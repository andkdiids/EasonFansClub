import fs from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const lock = 'exec 9<>"${APP_DIR}/.deploy.lock"'
const anchors = {
  deploy: [lock, 'flock -n 9 || die "Another production deployment is already in progress."'],
  rollback: [lock, 'flock -w 360 9 || die "Timed out waiting for the deployment lock."'],
}

const reviewedRcV3 = {"deploy":"5743231d45287b3492841f3d69da55447491517e2d5cc1f2f5575839e32576fd","rollback":"aaf61279c046d38d4b59e25f961320a31727cbc44b4f43062a5e11170f261a5d","helpers":"d665ea8087352d5bebfc1d1a4d8374632c2827ac503356dbdb6687def470793f"}
const reviewedApproved = {"helpers":"d665ea8087352d5bebfc1d1a4d8374632c2827ac503356dbdb6687def470793f","deploy":"0039fbc446cf1c380b26cd12b9ad35fb057b13e55239d49e38abe833dea12c13","rollback":"aaf61279c046d38d4b59e25f961320a31727cbc44b4f43062a5e11170f261a5d"}
const hash = value => createHash('sha256').update(value).digest('hex')

export function assembleLegacyWriter(mode, candidateDir, protectedSha, currentRoot = process.cwd()) {
  if (!Object.hasOwn(anchors, mode) || !/^[a-f0-9]{40}$/.test(protectedSha)) throw new Error('UNVERIFIED_LEGACY_WRITER')
  const candidate = path.join(candidateDir, 'scripts')
  const original = fs.readFileSync(path.join(candidate, mode === 'deploy' ? 'deploy-production-git.sh' : 'rollback-production-git.sh'), 'utf8')
  const lines = original.split('\n')
  const anchor = anchors[mode]
  const hits = lines.flatMap((line, i) => line === anchor[0] && lines[i + 1] === anchor[1] ? [i] : [])
  if (hits.length !== 1 || lines.filter(line => /^flock[ \t]/.test(line)).length !== 1) throw new Error('UNVERIFIED_LEGACY_LOCK')
  const helpers = fs.readFileSync(path.join(candidate, 'deploy-safety.sh'), 'utf8')
  const source = fs.readFileSync(path.join(currentRoot, 'scripts', 'deploy-safety.sh'), 'utf8')
  const approved = fs.readFileSync(path.join(currentRoot, 'scripts', mode + '-production-git.sh'), 'utf8').split('\n')
  const approvedLock = approved.findIndex((line, i) => line === anchor[0] && approved[i + 1] === anchor[1])
  const candidatePrefix = lines.slice(0, hits[0] + 2).join('\n') + '\n'
  const currentPrefix = approvedLock >= 0 ? approved.slice(0, approvedLock + 2).join('\n') + '\n' : ''
  const protectedPrefix = helpers === source && candidatePrefix === currentPrefix
  const pinnedRcPrefix = [reviewedRcV3, reviewedApproved].some(pin =>
    hash(helpers) === pin.helpers && hash(candidatePrefix) === pin[mode])
  if (!protectedPrefix && !pinnedRcPrefix) throw new Error('UNVERIFIED_LEGACY_PREFIX')
  // Preserve the candidate's guards and body exactly (including the subsequent
  // live SHA CAS); insert after the single lock and before any owned cleanup.
  lines.splice(hits[0] + 2, 0, 'deploy_shun_legacy_gate_locked "$APP_DIR" ' + protectedSha +
    ' || die "Legacy production writer refused by protected main or the Shun rollback floor."')
  const start = '# BEGIN SHUN RELEASE FLOOR POLICY\n', end = '# END SHUN RELEASE FLOOR POLICY\n'
  const from = source.indexOf(start), to = source.indexOf(end)
  if (from < 0 || to <= from || source.lastIndexOf(start) !== from || source.lastIndexOf(end) !== to) throw new Error('UNVERIFIED_FLOOR_POLICY')
  return [
    helpers,
    source.slice(from, to + end.length),
    lines.join('\n'),
  ].join('\n')
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    if (process.argv.length !== 5) throw new Error('UNVERIFIED_LEGACY_WRITER')
    process.stdout.write(assembleLegacyWriter(...process.argv.slice(2)))
  } catch {
    console.error('SHUN_LEGACY_WRITER_ASSEMBLY_REFUSED')
    process.exitCode = 1
  }
}
