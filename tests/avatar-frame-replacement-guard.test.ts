import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = (path: string) => readFileSync(path, 'utf8')
test('public entry does not auto-resume the legacy slot; explicitly opened drafts remain reachable', () => {
  const page = source('app/studio/avatar-frame/page.tsx')
  const choice = source('components/studio/AvatarFrameStart.tsx')
  const draft = source('lib/studio/use-frame-cloud-draft.ts')
  assert.match(page, /!project && !fresh && query\.resume !== '1'\) return <AvatarFrameStart/)
  assert.match(choice, /fresh=' \+ crypto\.randomUUID\(\)/)
  assert.match(choice, /avatar-frame\?resume=1/)
  assert.match(draft, /projectId\?\?\(fresh\?'fresh-'\+fresh:'new'\)/)
  assert.match(draft, /async function startFresh\(\)[\s\S]*if \(!\(await saveLocal\(\)\)\) return[\s\S]*router\.push\('\/studio\/avatar-frame\?fresh='\+crypto\.randomUUID\(\)\)/)
  assert.match(draft, /projectId:cloud\?\.id,expectedVersion:cloud\?\.version,requestKey:requestKey\.current/)
})
test('both admin routes forward explicit replacement; approval gates both sides of remote publication', () => {
  assert.match(source('app/admin/review/ReviewCenter.tsx'), /expectedActiveSubmissionId: published\.id/)
  assert.match(source('app/admin/avatar-frame-market/FrameMarketManager.tsx'), /expectedActiveSubmissionId:p\.activeSubmissionId/)
  assert.match(source('app/api/admin/review/route.ts'), /replacement: body\.replacement.*postFrameReview/)
  const approval = source('lib/studio/frame-review.ts')
  assert.match(approval, /APPROVAL_REPLACEMENT_REQUIRED[\s\S]*await publishAsset[\s\S]*APPROVAL_WORK_CHANGED/)
  assert.match(approval, /replacement\?\.preserveEffects \? \{\} : \{effects:Prisma\.DbNull\}/)
})
