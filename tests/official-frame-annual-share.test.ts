import assert from 'node:assert/strict'
import test from 'node:test'
import { readOfficialFrameProgress } from '@/lib/official-frame-evidence'
import { officialFrameOfferSchema, frameOfferIsClaimable } from '@/lib/official-frame-offer'
const value = { mode: 'CONDITIONAL_AUTO', rotation: 'ALL', visible: true, enabled: true,
  eligibility: { from:'2026-12-12T00:00:00Z', until:'2026-12-23T02:56:00Z' },
  claims:{until:'2026-12-23T04:59:00Z'}, conditions:[{kind:'ANNUAL_MEMOIR_SHARE_APPROVED',id:'annual-approved-2026'}] }
test('annual share uses only scoped approved evidence and binary progress; expired claim remains closed', async () => {
  const offer=officialFrameOfferSchema.parse(value)
  const now = new Date('2026-12-23T04:59:00Z')
  assert.equal(frameOfferIsClaimable(offer, now),false)
  let matching=false
  const db={ $queryRaw: async (parts: TemplateStringsArray,...values: unknown[])=>{
    const sql=parts.join('?')
    assert.match(sql,/JOIN AnnualMemoirConfig/)
    assert.match(sql,/m\.publishedYear=m\.year/)
    assert.match(sql,/c\.authorId=s\.userId/)
    assert.match(sql,/s\.status='APPROVED'/)
    assert.match(sql,/s\.reviewedAt<=/)
    assert.match(sql,/LIMIT 1/)
    assert.equal(values[0],'annual-approved-2026')
    assert.equal(values[1],'fixture-user')
    return matching?[{eligible:1}]:[]
  }} as unknown as Parameters<typeof readOfficialFrameProgress>[0]
  assert.equal((await readOfficialFrameProgress(db,'fixture-user',offer,now)).eligible,false)
  matching=true
  assert.equal((await readOfficialFrameProgress(db,'fixture-user',offer,now)).eligible,true)
})
