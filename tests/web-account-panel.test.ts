import assert from 'node:assert/strict'
import test from 'node:test'
import React, { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AccountSwitcherPanel } from '../components/AccountSwitcherPanel'

test('saved-account UI shows the current user first, preserves recency order and marks expired rows', () => {
  const rows = [
    { slotId: 'b', uid: 2, nickname: 'Fixture Recent', current: false, status: 'EXPIRED' as const, expiryReason: 'TIME' as const, avatarUrl: null, frame: null },
    { slotId: 'c', uid: 3, nickname: 'Fixture Older', current: false, status: 'VALID' as const, avatarUrl: null, frame: null },
    { slotId: 'a', uid: 1, nickname: 'Fixture Current', current: true, status: 'VALID' as const, avatarUrl: null, frame: null },
  ]
  const markup = renderPanel()
  function renderPanel() {
    const prior = Object.getOwnPropertyDescriptor(globalThis, 'React')
    Object.defineProperty(globalThis, 'React', { value: React, configurable: true })
    try { return renderToStaticMarkup(createElement(AccountSwitcherPanel, {
    snapshot: { view: { containerId: 'test-group', generation: '1' }, accounts: rows, maxSlots: 3 },
    beforeChange: async () => false,
    onIdentityChange: () => {},
    onUncertainOutcome: () => {},
    })) } finally {
      if (prior) Object.defineProperty(globalThis, 'React', prior)
      else Reflect.deleteProperty(globalThis, 'React')
    }
  }
  assert.match(markup, /Fixture Current.*Fixture Recent.*Fixture Older/)
  assert.match(markup, /目前帳號/)
  assert.match(markup, /登入已過期/)
  assert.match(markup, /UID 00001/)
  assert.match(markup, /disabled="">＋ 添加帳號/)
  assert.doesNotMatch(markup, /name="password"/)
  assert.doesNotMatch(markup, /退出全部帳號/)
  assert.doesNotMatch(markup, /test-group/)
})

test('security and older undifferentiated payloads request verification without claiming elapsed time', () => {
  const rows = [
    { slotId: 'security', uid: 11, nickname: 'Security Fixture', current: false, status: 'EXPIRED' as const, expiryReason: 'SECURITY' as const, avatarUrl: null, frame: null },
    { slotId: 'old', uid: 12, nickname: 'Old Payload Fixture', current: false, status: 'EXPIRED' as const, avatarUrl: null, frame: null },
    { slotId: 'time', uid: 13, nickname: 'Time Fixture', current: false, status: 'EXPIRED' as const, expiryReason: 'TIME' as const, avatarUrl: null, frame: null },
  ]
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'React')
  Object.defineProperty(globalThis, 'React', { value: React, configurable: true })
  try {
    const markup = renderToStaticMarkup(createElement(AccountSwitcherPanel, {
      snapshot: { view: { containerId: 'test-group', generation: '1' }, accounts: rows, maxSlots: 5 },
      beforeChange: async () => false, onIdentityChange: () => {}, onUncertainOutcome: () => {},
    }))
    assert.equal((markup.match(/需重新驗證/g) ?? []).length, 2)
    assert.equal((markup.match(/登入已過期/g) ?? []).length, 1)
  } finally {
    if (prior) Object.defineProperty(globalThis, 'React', prior)
    else Reflect.deleteProperty(globalThis, 'React')
  }
})
