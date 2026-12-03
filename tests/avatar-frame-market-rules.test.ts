import assert from 'node:assert/strict'
import test from 'node:test'
import { frameRevenue, frameRenewalExpiry, frameRevenueMonth, completedFrameRevenueWeek, frameSettlementAmount } from '../lib/avatar-frame-market-rules'
test('fixed rate and partial monthly cap are exact and never carry excluded units', () => {
 assert.equal(frameRevenue(74, BigInt(0)).effective, BigInt(1110))
 assert.equal(frameRevenue(127, BigInt(0)).effective, BigInt(1905))
 assert.deepEqual(frameRevenue(74, BigInt(1873500)), { theoretical: BigInt(1110), effective: BigInt(500), excluded: BigInt(610) })
 assert.equal(frameRevenue(127, BigInt(1874000)).effective, BigInt(0))
 assert.throws(()=>frameRevenue(1.5,BigInt(0)))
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
 assert.deepEqual(frameSettlementAmount(BigInt(127875),BigInt(350)),{payable:BigInt(128),carry:BigInt(225)})
 assert.throws(()=>frameSettlementAmount(BigInt(0),BigInt(1000)))
})
