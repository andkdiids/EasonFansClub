import assert from 'node:assert/strict'
import test from 'node:test'
import { frameRevenue, frameRenewalExpiry, frameRevenueMonth, completedFrameRevenueWeek, frameSettlementAmount } from '../lib/avatar-frame-market-rules'
test('fixed rate and partial monthly cap are exact and never carry excluded units', () => {
 assert.equal(frameRevenue(74, 0n).effective, 1110n)
 assert.equal(frameRevenue(127, 0n).effective, 1905n)
 assert.deepEqual(frameRevenue(74, 1873500n), { theoretical: 1110n, effective: 500n, excluded: 610n })
 assert.equal(frameRevenue(127, 1874000n).effective, 0n)
 assert.throws(()=>frameRevenue(1.5,0n))
})
test('renewal boundary is inclusive, preserves time and closes the window after renewal', () => {
 const now = new Date('2026-12-01T16:00:00Z'), expiry = new Date(now.getTime()+72*3600000)
 const next=frameRenewalExpiry(now,{permanent:false,expiresAt:expiry},30)
 assert.equal(next.getTime(),expiry.getTime()+30*86400000)
 assert.throws(()=>frameRenewalExpiry(now,{permanent:false,expiresAt:new Date(expiry.getTime()+1)},30))
 assert.throws(()=>frameRenewalExpiry(now,{permanent:false,expiresAt:next},60))
 assert.throws(()=>frameRenewalExpiry(now,{permanent:true,expiresAt:null},30))
 assert.equal(frameRenewalExpiry(now,{permanent:false,expiresAt:new Date(0)},60).getTime(),now.getTime()+60*86400000)
})
test('Beijing month and completed week retain original revenue attribution', () => {
 assert.equal(frameRevenueMonth(new Date('2026-11-30T15:59:59.999Z')),'2026-11')
 assert.equal(frameRevenueMonth(new Date('2026-11-30T16:00:00Z')),'2026-12')
 const w=completedFrameRevenueWeek(new Date('2026-12-06T16:10:00Z'))
 assert.equal(w.start.toISOString(),'2026-11-29T16:00:00.000Z')
 assert.equal(w.end.toISOString(),'2026-12-06T16:00:00.000Z')
 assert.equal(w.dueAt.toISOString(),'2026-12-06T16:10:00.000Z')
 assert.deepEqual(frameSettlementAmount(127875n,350n),{payable:128n,carry:225n})
 assert.throws(()=>frameSettlementAmount(0n,1000n))
})
