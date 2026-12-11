import { test } from 'node:test'
import { execFileSync } from 'node:child_process'

test('checks offline Shun floor certification and isolated locked atomic install', () => {
  execFileSync(process.execPath, ['--test', 'tests/shun-floor-install-offline.fixture.mjs'], { stdio: 'pipe' })
})
