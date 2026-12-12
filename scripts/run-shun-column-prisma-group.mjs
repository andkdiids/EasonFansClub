import { spawn, spawnSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

/**
 * Linux-only. Prisma and its engines run inside one new process group.
 * The caller retains the deploy lock while this supervisor waits for every
 * living group member to leave, even if the pnpm leader has already exited.
 * This is not a sandbox for intentionally daemonizing/reparented programs.
 */
async function main() {
  const [timeout, command, ...args] = process.argv.slice(2)
  const deadlineMs = Number(timeout)
  if (process.platform !== 'linux' || !command || !Number.isInteger(deadlineMs) ||
      deadlineMs < 100 || deadlineMs > 60_000) return 125
  const child = spawn(command, args, { detached: true, stdio: 'ignore' })
  const group = child.pid
  if (!group) {
    child.once('error', () => undefined)
    return 125
  }

  let interrupted = false
  const signals = ['SIGHUP', 'SIGINT', 'SIGTERM']
  for (const signal of signals) process.on(signal, () => { interrupted = true })
  let exited = false
  let status = 125
  child.once('exit', code => { status = code ?? 125; exited = true })
  child.once('error', () => { exited = true })

  function signalGroup(signal) {
    try { process.kill(-group, signal) }
    catch { /* The live group check decides when it is safe to return. */ }
  }
  function groupLive() {
    const ps = spawnSync('/usr/bin/ps', ['-eo', 'pgid=,stat='], { encoding: 'utf8', timeout: 1000 })
    if (ps.status !== 0 || typeof ps.stdout !== 'string') return null
    return ps.stdout.split('\n').some(line => {
      const [pgid, stat] = line.trim().split(/\s+/)
      return pgid === String(group) && !stat?.startsWith('Z')
    })
  }

  const deadline = performance.now() + deadlineMs
  let cleanupAt = 0
  let timedOut = false
  for (;;) {
    const now = performance.now()
    const live = groupLive()
    if (live === false && exited) return timedOut ? 124 : interrupted || cleanupAt !== 0 ? 125 : status
    if (cleanupAt === 0 && now >= deadline) timedOut = true
    if ((exited || interrupted || timedOut || live === null) && cleanupAt === 0) {
      cleanupAt = now
      signalGroup('SIGTERM')
    }
    if (cleanupAt !== 0 && now - cleanupAt >= 2000) signalGroup('SIGKILL')
    // Unknown observation fails closed: never release the lock while an
    // unverified process group could still execute a migration.
    await delay(100)
  }
}

try { process.exitCode = await main() }
catch { process.exitCode = 125 }
