/** Direct-Node-PID observations for the disposable hosted QA runner. */
import { readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'

export function readSample(pid, read = readFileSync, readlink = readlinkSync) {
  const proc = '/proc/' + pid
  if (!['node', 'nodejs'].includes(basename(readlink(proc + '/exe')))) throw new Error('not node')
  const stat = read(proc + '/stat', 'utf8')
  const fields = stat.slice(stat.lastIndexOf(')') + 1).trim().split(/\s+/)
  const status = read(proc + '/status', 'utf8')
  const metric = name => Number(status.match(new RegExp('^' + name + ':\\s+(\\d+)\\s+kB$', 'm'))?.[1])
  const numbers = [Number(fields[19]), Number(fields[11]) + Number(fields[12]), metric('VmRSS'), metric('VmHWM')]
  if (numbers.some(n => !Number.isSafeInteger(n) || n < 0)) throw new Error('invalid counters')
  return { start: numbers[0], ticks: numbers[1], rss: numbers[2], hwm: numbers[3],
    children: Boolean(read(proc + '/task/' + pid + '/children', 'utf8').trim()) }
}

export function take(role, pid, sample = readSample) {
  if (!pid) return { role, status: 'not-present' }
  try {
    const initial = sample(pid)
    return { role, pid, initial, samples: 1, childPidsObserved: initial.children, sampledWindowPeakRssKiB: initial.rss }
  } catch {
    return { role, status: 'unsupported-process-identity-or-counters' }
  }
}

export function update(state, sample = readSample) {
  if (state.status) return
  try {
    const last = sample(state.pid)
    if (last.start !== state.initial.start || last.ticks < state.initial.ticks) throw new Error('pid changed')
    state.last = last
    state.samples++
    state.childPidsObserved ||= last.children
    state.sampledWindowPeakRssKiB = Math.max(state.sampledWindowPeakRssKiB, last.rss)
  } catch {
    state.status = 'unsupported-process-exited-replaced-or-counters'
  }
}

export function report(state, hz) {
  if (state.status || !state.last) return { role: state.role, status: state.status || 'unsupported-no-end-sample' }
  const { role, initial, last, samples, childPidsObserved, sampledWindowPeakRssKiB } = state
  return { role, status: 'sampled-direct-node-pid-only', samples, childPidsObserved,
    cpuMs: Math.round((last.ticks - initial.ticks) * 100_000 / hz) / 100,
    startRssKiB: initial.rss, endRssKiB: last.rss, sampledWindowPeakRssKiB,
    lifetimeHwmStartKiB: initial.hwm, lifetimeHwmEndKiB: last.hwm }
}

function main() {
  const [mode, webId, packetId, clk, ready] = process.argv.slice(2)
  const [web, packet, hz] = [webId, packetId, clk].map(Number)
  if (!['baseline', 'split'].includes(mode) || ![web, packet, hz].every(Number.isSafeInteger) ||
      web < 2 || packet < 0 || packet === 1 || hz < 1 || !ready) return
  const start = performance.now()
  const states = [take('web', web), take('packet', packet)]
  const sample = () => states.forEach(s => update(s))
  function finish(status) {
    clearInterval(interval)
    clearTimeout(cap)
    sample()
    console.log(JSON.stringify({ phase: 'qa-resource-arm', mode, status,
      window: 'after-service-readiness-through-test-fixture-cleanup',
      windowMs: Math.round(performance.now() - start), periodMs: 1000,
      processes: states.map(s => report(s, hz)),
      mysqlProcessCpu: 'unsupported', mysqlPoolOccupancy: 'unsupported', mysqlRowLockDeltas: 'unsupported' }))
  }
  const interval = setInterval(sample, 1000)
  const cap = setTimeout(() => finish('unsupported-window-sample-limit'), 650_000)
  process.once('SIGTERM', () => finish('complete'))
  writeFileSync(ready, '', { flag: 'wx' })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
