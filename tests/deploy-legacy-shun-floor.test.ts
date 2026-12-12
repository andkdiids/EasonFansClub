import { test } from 'node:test'
import { execFileSync } from 'node:child_process'

test('exercises the actual production-floor Bash and writer assembly in isolation', () => {
  execFileSync(process.execPath, ['--test', 'tests/deploy-legacy-shun-floor.fixture.mjs'], { stdio: 'pipe' })
})
