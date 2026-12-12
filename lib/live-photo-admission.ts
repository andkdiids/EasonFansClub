
import { randomUUID } from 'node:crypto'
import { lstat, open, readFile, realpath, readdir, rename, unlink } from 'node:fs/promises'
import { isAbsolute, join, normalize } from 'node:path'

const PAUSED = 'paused'
const EPOCH = 'epoch'
const TOKEN = /^[a-f0-9-]{36}$/
export type LivePhotoAdmission<T> = { admitted: true; value: T } | { admitted: false }

async function readOptional(path: string) {
  try { return await readFile(path, 'utf8') }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export async function livePhotoAdmissionRoot() {
  const root = process.env.LIVE_PHOTO_DEPLOY_GATE_DIR
  if (root === undefined) return null
  if (!root || !isAbsolute(root) || normalize(root) !== await realpath(root)) throw new Error('Invalid Live Photo admission directory')
  const info = await lstat(root)
  const uid = process.getuid?.()
  if (!info.isDirectory() || (uid !== undefined && (info.uid !== uid || (info.mode & 0o077) !== 0))) {
    throw new Error('Live Photo admission directory is not private to the Web process owner')
  }
  return root
}

export async function livePhotoAdmissionEpoch() {
  const root = await livePhotoAdmissionRoot()
  return root ? (await readOptional(join(root, EPOCH)) ?? 'initial') : 'unconfigured'
}

export async function withLivePhotoAdmission<T>(work: () => Promise<T>): Promise<LivePhotoAdmission<T>> {
  const root = await livePhotoAdmissionRoot()
  if (!root) return { admitted: true, value: await work() }
  const path = join(root, 'active-' + process.pid + '-' + randomUUID())
  const marker = await open(path, 'wx', 0o600)
  let paused = false
  try {
    await marker.close()
    // A freeze starts by installing the pause marker. Register *before* checking it;
    // drain then either sees this entry or this operation can never enter work.
    paused = await readOptional(join(root, PAUSED)) !== null
    return paused ? { admitted: false } : { admitted: true, value: await work() }
  } finally { await unlink(path) }
}

/** Preserve an independent write lease even if the admitted Web process crashes. */
export async function retainLivePhotoPut(key: string) {
  const root = await livePhotoAdmissionRoot()
  if (!root) throw new Error('Live Photo admission directory not configured')
  const path = join(root, 'put-' + process.pid + '-' + randomUUID())
  const marker = await open(path, 'wx', 0o600)
  try {
    // Private maintenance-only metadata; not a public log or an object URL.
    await marker.writeFile(JSON.stringify({ key, startedAt: new Date().toISOString() }))
    await marker.sync()
  } finally { await marker.close() }
  return () => unlink(path)
}

// Local maintenance only. Invoke as the Web OS user under the existing deployment lock.
export async function freezeLivePhotoAdmission() {
  const root = await livePhotoAdmissionRoot()
  if (!root) throw new Error('Live Photo admission directory not configured')
  const id = randomUUID()
  const marker = await open(join(root, PAUSED), 'wx', 0o600)
  try { await marker.writeFile(id) } finally { await marker.close() }
  return id
}
export async function verifyLivePhotoAdmissionDrain(id: string) {
  const root = await livePhotoAdmissionRoot()
  if (!root || !TOKEN.test(id) || id !== await readOptional(join(root, PAUSED))) throw new Error('Live Photo pause token mismatch')
  return (await readdir(root)).every(name => name === PAUSED || name === EPOCH)
}
export async function resumeLivePhotoAdmission(id: string) {
  const root = await livePhotoAdmissionRoot()
  if (!root || !TOKEN.test(id) || id !== await readOptional(join(root, PAUSED))) throw new Error('Live Photo pause token mismatch')
  // One rename both resumes intake and invalidates the GET's old recovery epoch.
  await rename(join(root, PAUSED), join(root, EPOCH))
}
