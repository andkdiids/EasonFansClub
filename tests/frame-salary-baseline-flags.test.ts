import assert from 'node:assert/strict'
import test from 'node:test'
import { frameSalaryWorkerFlagIsUnambiguouslyOff as off } from '../scripts/frame-salary-baseline-flags'

const flag = 'FRAME_CREATOR_WEEKLY_SALARY_V2'

test('an absent or single unquoted literal-zero salary worker flag is unambiguously off', () => {
  assert.ok(off('', undefined))
  assert.ok(off('UNRELATED_VALUE=0\r\n', '0'))
  assert.ok(off(`# ${flag}=1\r\n  export ${flag} = 0  # off\r\n`, undefined))
  assert.ok(off(`${flag}=0\n`, '0'))
})

test('ambiguous shared or inherited salary declarations fail closed', () => {
  for (const raw of [
    `${flag}=1`, `${flag}=true`, `${flag}=""`, `${flag}="0"`,
    `${flag}=\${ENABLED}`, `${flag}: 0`, `${flag}=0\nexport ${flag}=0`,
    `${flag}=0\n${flag}=1`, `OTHER_REF=\${${flag}}`,
  ]) assert.equal(off(raw, undefined), false, raw)
  for (const inherited of ['', '1', 'true', ' 0 ', '\${UNSET}']) assert.equal(off(`${flag}=0`, inherited), false)
})
