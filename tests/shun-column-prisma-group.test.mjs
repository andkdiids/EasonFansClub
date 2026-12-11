import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'

const supervisor = 'scripts/run-shun-column-prisma-group.mjs'
const linux = { skip: process.platform !== 'linux' }
const cmd = process.execPath
const lockProbe = path => spawnSync('flock', ['-n', path, 'true']).status
const stubborn = 'process.on("SIGTERM",()=>{});require("node:fs").writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},1000)'
const program = [
  'const {spawn}=require("node:child_process");',
  'const fs=require("node:fs");',
  'const descendant=spawn(process.execPath,["-e",process.argv[2],process.argv[1]],{stdio:"ignore"});',
  'if(process.argv[3]==="leader-exits"){const interval=setInterval(()=>{',
  'if(fs.existsSync(process.argv[1])){clearInterval(interval);descendant.unref();process.exit(0)}',
  '},10)}else{setInterval(()=>{},1000)}',
].join('')

function live(pid) {
  const out = spawnSync('/usr/bin/ps', ['-p', String(pid), '-o', 'stat='], { encoding: 'utf8' })
  return out.status === 0 && !!out.stdout.trim() && !out.stdout.trim().startsWith('Z')
}

for (const behavior of ['leader-exits', 'waits', 'external-term']) {
  test('schema-only supervisor drains all living members before flock release: ' + behavior, linux, async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'shun-group-qa-'))
    const pidFile = join(tmp, 'descendant')
    const lock = join(tmp, 'lock')
    const runner = spawn('flock', ['-n', lock, cmd, supervisor, '3000', cmd, '-e', program, pidFile, stubborn, behavior], {
      stdio: 'ignore',
    })
    const result = once(runner, 'exit')
    try {
      let pid
      for (let count = 0; count < 60; count++) {
        try { pid = Number(readFileSync(pidFile, 'utf8')); if (pid > 0) break } catch { /* await the child */ }
        await delay(30)
      }
      assert.ok(pid > 0)
      if (behavior !== 'leader-exits') {
        assert.equal(lockProbe(lock), 1)
        assert.equal(live(pid), true)
      }
      if (behavior === 'external-term') {
        const leader = spawnSync('/usr/bin/ps', ['--ppid', String(runner.pid), '-o', 'pid='], { encoding: 'utf8' })
        process.kill(Number(leader.stdout.trim()), 'SIGTERM')
      }
      const [exit, signal] = await result
      assert.equal(signal, null)
      assert.equal(exit, behavior === 'waits' ? 124 : 125)
      assert.equal(live(pid), false)
      assert.equal(lockProbe(lock), 0)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
}

test('a clean migration exit returns its unchanged success or failure', linux, () => {
  for (const code of [0, 19]) {
    const result = spawnSync(cmd, [supervisor, '3000', cmd, '-e', 'process.exit(' + code + ')'])
    assert.equal(result.status, code)
  }
})
