import test from 'node:test'
import assert from 'node:assert/strict'
import { readSample, update, take, report } from './packet-qa-resource-sample.mjs'

test('direct Node clock delta, sampled window peak, lifetime HWM and PID reuse', () => {
  const sample = (start, ticks, rss, hwm) => {
    const fields = Array(25).fill('0')
    fields[19] = start
    fields[11] = ticks - 1
    fields[12] = 1
    return pid => readSample(pid, file => file.endsWith('/stat') ? '42 (next ) with spaces) ' + fields.join(' ')
      : file.endsWith('/status') ? 'VmRSS: ' + rss + ' kB\nVmHWM: ' + hwm + ' kB\n' : '',
    () => '/usr/bin/node')
  }
  const s = take('web', 42, sample(99, 10, 20, 35))
  update(s, sample(99, 17, 31, 35))
  update(s, sample(99, 25, 25, 40))
  const out = report(s, 100)
  assert.deepEqual([out.cpuMs, out.startRssKiB, out.endRssKiB, out.sampledWindowPeakRssKiB, out.lifetimeHwmEndKiB], [150, 20, 25, 31, 40])
  update(s, sample(100, 26, 25, 40))
  assert.equal(report(s, 100).status, 'unsupported-process-exited-replaced-or-counters')
  assert.equal(report(s, 100).cpuMs, undefined)
})

test('missing counters and absent process roles are not zero resource usage', () => {
  assert.equal(report(take('packet', 0), 100).status, 'not-present')
  assert.equal(report(take('web', 42, pid => readSample(pid, () => '', () => '/usr/bin/nginx')), 100).status,
    'unsupported-process-identity-or-counters')
})
