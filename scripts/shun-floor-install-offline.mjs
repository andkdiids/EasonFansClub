import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'

const SHA = /^[a-f0-9]{40}$/
const DIGEST = /^[a-f0-9]{64}$/
const record = '.shun-rollback-floor-v1'
const header = 'ECFC_SHUN_ESCROW_FLOOR_V1'
const protocol = 'ECFC_SHUN_ESCROW_HOLD_V1'
const matrixChecks = ['recovery_b2_to_b1', 'below_floor_denial', 'pending_hold_restart', 'dormant_wallet']

function must(value, reason) { if (!value) throw new Error(reason) }
function directory(p) { must(fs.lstatSync(p).isDirectory() && fs.realpathSync(p) === p, 'FLOOR_PATH_UNVERIFIED') }
function read(p, limit = 4096) {
  const before = fs.lstatSync(p)
  must(before.isFile() && before.size <= limit, 'FLOOR_PATH_UNVERIFIED')
  const fd = fs.openSync(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try {
    const stat = fs.fstatSync(fd)
    must(stat.isFile() && stat.ino === before.ino && stat.dev === before.dev && stat.size <= limit, 'FLOOR_PATH_UNVERIFIED')
    return fs.readFileSync(fd)
  } finally { fs.closeSync(fd) }
}
function shaFile(release, expected) {
  must(read(path.join(release, '.deployed-sha'), 42).toString() === expected + '\n', 'FLOOR_ARTIFACT_UNVERIFIED')
}

function layout(appDir, review) {
  directory(appDir)
  const releaseRoot = path.join(appDir, 'releases')
  const shared = path.join(appDir, 'shared')
  directory(releaseRoot)
  directory(shared)
  const current = path.join(appDir, 'current')
  must(fs.lstatSync(current).isSymbolicLink(), 'FLOOR_ARTIFACT_UNVERIFIED')
  const b2 = fs.realpathSync(current)
  must(path.dirname(b2) === releaseRoot, 'FLOOR_ARTIFACT_UNVERIFIED')
  directory(b2)
  shaFile(b2, review.b2)
  const target = read(path.join(b2, '.rollback-target')).toString().split('\n')
  must(target.length === 3 && !target[2] && target[1] === review.b1, 'FLOOR_ROLLBACK_UNVERIFIED')
  const b1 = target[0]
  must(path.dirname(b1) === releaseRoot && b1 !== b2, 'FLOOR_ROLLBACK_UNVERIFIED')
  directory(b1)
  shaFile(b1, review.b1)
  return { shared, b1, b2 }
}

export function certifyShunFloorPlan(review, evidence) {
  must(review && evidence && [review.protected, review.b1, review.b2].every(s => SHA.test(s ?? '')) &&
    review.b1 !== review.b2 && DIGEST.test(review.schemaDigest ?? '') && DIGEST.test(review.matrixDigest ?? '') &&
    /^\d{6,20}$/.test(review.matrixRun ?? ''), 'FLOOR_REVIEW_UNVERIFIED')
  must(evidence.protected === review.protected && evidence.schemaDigest === review.schemaDigest &&
    evidence.protocol === protocol && evidence.dark === true &&
    evidence.b1?.sha === review.b1 && evidence.b2?.sha === review.b2 &&
    evidence.b1.protocol === protocol && evidence.b2.protocol === protocol &&
    evidence.b2.runningWeb === true && evidence.b2.runningWorker === true &&
    evidence.matrix?.digest === review.matrixDigest && evidence.matrix?.run === review.matrixRun &&
    evidence.matrix.b1 === review.b1 && evidence.matrix.b2 === review.b2 &&
    matrixChecks.every(name => evidence.matrix.checks?.[name] === 'PASS'), 'FLOOR_EVIDENCE_UNVERIFIED')
  return Buffer.from([header, review.b1, review.b2, ''].join('\n'))
}


// Pure plan only. The trusted installer supplies protected, source-pinned evidence;
// a requested ref or an environment flag is not proof of compatibility.
export function certifyShunSuccessorPlan(installed, review, evidence) {
  must(Buffer.isBuffer(installed) && installed.length <= 4096, 'FLOOR_RECORD_UNVERIFIED')
  const rows = installed.toString('ascii').split('\n')
  must(rows.shift() === header && rows.pop() === '' && rows.length >= 2 && rows.length <= 64 &&
    rows.every(sha => SHA.test(sha)) && new Set(rows).size === rows.length &&
    Buffer.from([header, ...rows, ''].join('\n')).equals(installed), 'FLOOR_RECORD_UNVERIFIED')
  must(review && [review.protected, review.running, review.candidate].every(sha => SHA.test(sha ?? '')) &&
    rows.includes(review.running) && review.running !== review.candidate &&
    review.protected === review.candidate && DIGEST.test(review.schemaDigest ?? '') &&
    DIGEST.test(review.matrixDigest ?? '') && /^\d{6,20}$/.test(review.matrixRun ?? ''), 'FLOOR_REVIEW_UNVERIFIED')
  must(evidence?.protocol === protocol && evidence.protected === review.protected &&
    evidence.running === review.running && evidence.candidate === review.candidate &&
    evidence.schemaDigest === review.schemaDigest &&
    evidence.matrix?.digest === review.matrixDigest && evidence.matrix?.run === review.matrixRun &&
    evidence.matrix.running === review.running && evidence.matrix.candidate === review.candidate &&
    matrixChecks.every(name => evidence.matrix.checks?.[name] === 'PASS'), 'FLOOR_EVIDENCE_UNVERIFIED')
  if (rows.includes(review.candidate)) return installed
  must(rows.length < 64, 'FLOOR_CAPACITY_EXCEEDED')
  return Buffer.from([header, ...rows, review.candidate, ''].join('\n'))
}

// Pure process verifier. A trusted host caller must obtain pm2Rows locally
// and resolve the live Linux /proc/<pid>/cwd; never use caller-provided JSON.
export function verifyShunLiveProcessPair(activeRelease, releaseSha, pm2Rows, processCwd) {
  must(path.isAbsolute(activeRelease) && SHA.test(releaseSha) && Array.isArray(pm2Rows) &&
    typeof processCwd === 'function', 'FLOOR_PROCESS_UNVERIFIED')
  const ids = []
  for (const name of ['easonfansclub', 'instagram-sync-worker']) {
    const matching = pm2Rows.filter(row => row?.name === name)
    must(matching.length === 1, 'FLOOR_PROCESS_UNVERIFIED')
    const row = matching[0], env = row.pm2_env
    must(env?.status === 'online' && env.DEPLOY_SHA === releaseSha && Number.isSafeInteger(row.pid) && row.pid > 1 &&
      processCwd(row.pid) === activeRelease, 'FLOOR_PROCESS_UNVERIFIED')
    ids.push(row.pid)
  }
  must(ids[0] !== ids[1], 'FLOOR_PROCESS_UNVERIFIED')
  return { runningWeb: true, runningWorker: true }
}

function lock(appDir, fd) {
  must(process.platform === 'linux' && fd === 9, 'FLOOR_LOCK_UNVERIFIED')
  const expected = fs.lstatSync(path.join(appDir, '.deploy.lock'))
  const actual = fs.fstatSync(fd)
  must(expected.isFile() && actual.isFile() && expected.ino === actual.ino && expected.dev === actual.dev, 'FLOOR_LOCK_UNVERIFIED')
  // flock on an inherited, same open description is re-entrant. If the caller
  // only opened it, acquiring it here still holds it for this process's fd 9.
  const stdio = Array(10).fill('ignore'); stdio[9] = fd
  execFileSync('flock', ['-n', '9'], { stdio, timeout: 2000 })
}

/** Offline component only: no CLI, policy, workflow or production attester.
 * A later trusted caller must supply source-pinned review and authenticated live
 * DB/schema/Web/Worker + CI evidence. Never accept those from dispatch inputs.
 * The initial pair intentionally never appends. Real activation additionally
 * requires a separately reviewed successor-certification path under this lock;
 * otherwise any future compatible deployment would still be refused.
 */
/** Inactive successor installer: intended only for a future authenticated host caller. */
export function extendShunFloorLocked({ appDir, fd, review, attest }) {
  lock(appDir, fd)
  directory(appDir)
  const releaseRoot = path.join(appDir, 'releases'), shared = path.join(appDir, 'shared')
  directory(releaseRoot)
  directory(shared)
  const current = path.join(appDir, 'current'), file = path.join(shared, record)
  function verifyActive() {
    must(fs.lstatSync(current).isSymbolicLink(), 'FLOOR_ARTIFACT_UNVERIFIED')
    const release = fs.realpathSync(current)
    must(path.dirname(release) === releaseRoot, 'FLOOR_ARTIFACT_UNVERIFIED')
    directory(release)
    shaFile(release, review.running)
    const cert = read(path.join(release, '.shun-pack-servicing'), 128).toString()
    must(cert === 'shun-pack-servicing-v1 ' + review.running + '\n', 'FLOOR_ARTIFACT_UNVERIFIED')
    return release
  }
  const active = verifyActive()
  const original = read(file)
  const evidence = attest(active)
  const extended = certifyShunSuccessorPlan(original, review, evidence)
  must(evidence.runningRelease === active && verifyActive() === active &&
    read(file).equals(original), 'FLOOR_ARTIFACT_UNVERIFIED')
  if (extended.equals(original)) return 'UNCHANGED'
  const pending = path.join(shared, '.shun-floor-next-' + randomBytes(16).toString('hex'))
  const out = fs.openSync(pending, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600)
  try {
    fs.writeFileSync(out, extended)
    fs.fsyncSync(out)
    must(verifyActive() === active && read(file).equals(original), 'FLOOR_ARTIFACT_UNVERIFIED')
    fs.renameSync(pending, file)
    const dir = fs.openSync(shared, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY)
    try { fs.fsyncSync(dir) } finally { fs.closeSync(dir) }
  } finally {
    fs.closeSync(out)
    if (fs.existsSync(pending)) fs.unlinkSync(pending)
  }
  return 'EXTENDED'
}

export function installShunFloorLocked({ appDir, fd, review, attest }) {
  lock(appDir, fd)
  const initial = layout(appDir, review)
  const proof = attest(initial)
  const data = certifyShunFloorPlan(review, proof)
  must(proof.b1.releasePath === initial.b1 && proof.b2.releasePath === initial.b2, 'FLOOR_EVIDENCE_UNVERIFIED')
  const final = layout(appDir, review)
  must(final.b1 === initial.b1 && final.b2 === initial.b2 && final.shared === initial.shared, 'FLOOR_ARTIFACT_UNVERIFIED')
  const file = path.join(final.shared, record)
  const present = fs.lstatSync(file, { throwIfNoEntry: false })
  if (present) {
    must(read(file).equals(data), 'FLOOR_ALREADY_DIFFERENT')
    return 'UNCHANGED'
  }
  // Linux link(2), unlike rename, refuses to replace an existing destination.
  // Make only the exact reviewed pair visible and never unlink the floor.
  const pending = path.join(final.shared, '.shun-floor-draft-' + randomBytes(16).toString('hex'))
  const out = fs.openSync(pending, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600)
  try {
    fs.writeFileSync(out, data)
    fs.fsyncSync(out)
    fs.linkSync(pending, file)
    const dir = fs.openSync(final.shared, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY)
    try { fs.fsyncSync(dir) } finally { fs.closeSync(dir) }
  } finally {
    fs.closeSync(out)
    fs.unlinkSync(pending)
  }
  return 'INSTALLED'
}
