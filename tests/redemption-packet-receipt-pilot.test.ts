import assert from 'node:assert/strict'
import test from 'node:test'
import { packetReceiptPilotEnabled } from '../lib/redemption-packet-receipt-pilot'

test('packet receipt pilot requires an explicit server mode and valid bounded account allowlist', () => {
  const owner = 'synthetic-owner'
  const outsider = 'synthetic-other'
  assert.equal(packetReceiptPilotEnabled(owner, '', owner), false)
  assert.equal(packetReceiptPilotEnabled(owner, 'true', owner), false)
  assert.equal(packetReceiptPilotEnabled(owner, '1', ''), false)
  assert.equal(packetReceiptPilotEnabled(owner, '1', '*, '+owner), false)
  assert.equal(packetReceiptPilotEnabled(owner, '1', owner+','+owner), false)
  assert.equal(packetReceiptPilotEnabled(owner, '1', Array.from({length:17}, (_,i)=>owner+i).join(',')), false)
  assert.equal(packetReceiptPilotEnabled(outsider, '1', owner), false)
  assert.equal(packetReceiptPilotEnabled(owner, '1', owner), true)
})
