import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { clinicWebDisplayHeaders, omitClinicDisplayBadges } from '../lib/clinic-display'

const read = (path: string) => readFileSync(path, 'utf8')

test('Web 门诊身份展示不加载个人勋章，头像框保留；App 保持原包装', () => {
  const identity = read('components/clinic/ClinicIdentityBadge.tsx')
  const service = read('lib/clinic-service.ts')
  assert.doesNotMatch(identity, /UserDisplayName|equippedBadges|equippedBadge/)
  assert.match(identity, /SafeAvatar[^>]*uid=\{publicIdentity\.uid\}/)
  assert.equal(omitClinicDisplayBadges(new Request('https://fixture.invalid')), false)
  assert.equal(omitClinicDisplayBadges(new Request('https://fixture.invalid', { headers: clinicWebDisplayHeaders })), true)
  assert.match(service, /omitDisplayBadges \? undefined : await getEquippedBadgesForUsers/)
  assert.match(service, /equippedBadges,\s*equippedBadge: equippedBadges\[0\] \|\| null/)
  assert.match(service, /triggerBadgeEvaluation\(input.authorId, 'CLINIC_CONSULTATION_CHANGED'/)
})
