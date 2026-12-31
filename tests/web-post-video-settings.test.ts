import assert from 'node:assert/strict'
import test from 'node:test'
import { checkFinalOutput } from '../lib/web-post-video-policy'
import { applyVideoPostAdminDuration, applyVideoPostPilot, DEFAULT_VIDEO_POST_SETTINGS, parseAdminVideoPostSettings, parseVideoPostSettings, resolveVideoPostPolicy } from '../lib/web-post-video-settings'

test('a dormant 15-second pilot admits only its authenticated test owner and worker', () => {
  const account = 'test-account-123'
  const settings = {...DEFAULT_VIDEO_POST_SETTINGS, maxDurationSeconds: 15} as const
  for (const unset of [undefined, '', ' ', '*', 'user one']) {
    assert.equal(applyVideoPostPilot(settings, unset, 'worker').enabled, false)
    assert.equal(applyVideoPostPilot(settings, unset, {userId: account}).enabled, false)
  }
  assert.equal(applyVideoPostPilot(settings, account, {userId: 'different-user'}).enabled, false)
  assert.equal(applyVideoPostPilot(settings, account, {userId: account, privatePost: false}).enabled, false)
  assert.equal(applyVideoPostPilot(settings, account, {userId: account, privatePost: true}).enabled, true)
  assert.equal(applyVideoPostPilot(settings, account, {userId: account}).enabled, true)
  assert.equal(applyVideoPostPilot(settings, account, 'worker').enabled, true)
  assert.equal(applyVideoPostPilot(DEFAULT_VIDEO_POST_SETTINGS, account, 'worker').enabled, false)
  assert.equal(applyVideoPostPilot({...settings, enabled: true, maxDurationSeconds: 30}, account, {userId: 'different-user', privatePost: false}).maxDurationSeconds, 30)
})

const envelope = {
  maxBytes: 1_000, maxCount: 3, maxPixels: 10_000,
  maxFrameRate: 60, maxConcurrentUploads: 2, maxReservedUploadBytes: 2_000,
}
const media = { bytes: 100, durationMs: 1000, width: 100, height: 100, frameRate: 30 }

test('administrator duration is independent of normal limits; no bypass of global switch, pilot or resource envelope', () => {
  const settings = {...DEFAULT_VIDEO_POST_SETTINGS, enabled: true, maxDurationSeconds: 15} as const
  for (const role of ['ADMIN','SUPER_ADMIN']) {
    const policy = resolveVideoPostPolicy(applyVideoPostAdminDuration(settings, role), envelope)!
    assert.equal(policy.maxDurationSeconds,null)
    assert.doesNotThrow(()=>checkFinalOutput({...media,durationMs:31_000},policy))
    assert.throws(()=>checkFinalOutput({...media,durationMs:31_000,bytes:1001},policy),/resource_limit/)
    assert.equal(resolveVideoPostPolicy(applyVideoPostAdminDuration({...settings,adminMaxDurationSeconds:30},role),envelope)?.maxDurationSeconds,30)
  }
  for (const role of ['USER','MODERATOR',null]) {
    const policy = resolveVideoPostPolicy(applyVideoPostAdminDuration(settings,role),envelope)!
    assert.equal(policy.maxDurationSeconds,15)
    assert.throws(()=>checkFinalOutput({...media,durationMs:31_000},policy),/duration_limit/)
  }
  const pilot = {...settings,enabled:false,pilotUserId:'private-test-owner'}
  assert.deepEqual(applyVideoPostAdminDuration(pilot,'SUPER_ADMIN'),pilot)
  assert.equal(applyVideoPostPilot(applyVideoPostAdminDuration(pilot,'ADMIN'),undefined,{userId:'private-test-owner'}).maxDurationSeconds,15)
  assert.equal(applyVideoPostPilot(applyVideoPostAdminDuration(pilot,'ADMIN'),undefined,{userId:'another-admin'}).enabled,false)
  for(const adminMaxDurationSeconds of [15,30,60,null] as const) assert.equal(parseVideoPostSettings({...settings,adminMaxDurationSeconds}).adminMaxDurationSeconds,adminMaxDurationSeconds)
  for(const adminMaxDurationSeconds of [0,31,'60',true,undefined]) assert.throws(()=>parseVideoPostSettings({...settings,adminMaxDurationSeconds}),/invalid_settings/)
})

test('suggested default is 60 seconds, dormant, and does not invent resource defaults', () => {
  assert.deepEqual(DEFAULT_VIDEO_POST_SETTINGS, { enabled: false, maxDurationSeconds: 60, maxBytes: null, maxCount: null })
  assert.equal(resolveVideoPostPolicy({ ...DEFAULT_VIDEO_POST_SETTINGS, enabled: true }, null), null)
  assert.throws(() => checkFinalOutput(media, resolveVideoPostPolicy(DEFAULT_VIDEO_POST_SETTINGS, envelope)!), /disabled/)
})

test('only 15, 30, 60 seconds or explicit unlimited are accepted; cap measured output', () => {
  for (const maxDurationSeconds of [15, 30, 60, null] as const) {
    const settings = parseVideoPostSettings({ ...DEFAULT_VIDEO_POST_SETTINGS, enabled: true, maxDurationSeconds })
    const policy = resolveVideoPostPolicy(settings, envelope)!
    const durationMs = maxDurationSeconds === null ? 500_000 : maxDurationSeconds * 1000
    assert.doesNotThrow(() => checkFinalOutput({ ...media, durationMs }, policy))
    if (maxDurationSeconds !== null) assert.throws(() => checkFinalOutput({ ...media, durationMs: durationMs + 1 }, policy), /duration_limit/)
    assert.throws(() => checkFinalOutput({ ...media, bytes: 1001 }, policy), /resource_limit/)
  }
})

test('optional admin bytes/count tighten explicitly provisioned worker envelope and never raise it', () => {
  const enabled = { ...DEFAULT_VIDEO_POST_SETTINGS, enabled: true }
  const limited = resolveVideoPostPolicy({ ...enabled, maxBytes: 80, maxCount: 1 }, envelope)!
  assert.equal(limited.maxCount, 1)
  assert.throws(() => checkFinalOutput(media, limited), /resource_limit/)
  const capped = resolveVideoPostPolicy({ ...enabled, maxBytes: 9_999, maxCount: 9 }, envelope)!
  assert.equal(capped.maxBytes, 1_000)
  assert.equal(capped.maxCount, 3)
  assert.equal(resolveVideoPostPolicy(enabled, envelope)?.maxBytes, 1_000)
  assert.throws(() => resolveVideoPostPolicy(enabled, { ...envelope, maxReservedUploadBytes: 999 }), /invalid_policy/)
})

test('rejects malformed, incomplete, arbitrary-key and worker-option payloads', () => {
  for (const input of [
    null, [], {}, { enabled: true },
    { ...DEFAULT_VIDEO_POST_SETTINGS, maxDurationSeconds: '60' },
    { ...DEFAULT_VIDEO_POST_SETTINGS, maxDurationSeconds: 0 },
    { ...DEFAULT_VIDEO_POST_SETTINGS, maxBytes: 0 },
    { ...DEFAULT_VIDEO_POST_SETTINGS, maxCount: 1.5 },
    { ...DEFAULT_VIDEO_POST_SETTINGS, enabled: 'true' },
    { ...DEFAULT_VIDEO_POST_SETTINGS, key: 'media.other' },
    { ...DEFAULT_VIDEO_POST_SETTINGS, maxFrameRate: 120 },
  ]) assert.throws(() => parseVideoPostSettings(input), /invalid_settings/)
})

test('admin pilot only nominates the authenticated account, private posts, and a disabled 15-second rollout', () => {
  const actor = 'authorized-admin-23'
  const fresh = {...DEFAULT_VIDEO_POST_SETTINGS, maxDurationSeconds: 15} as const
  const chosen = parseAdminVideoPostSettings({...fresh, pilotForCurrentAdmin: true}, actor)
  assert.equal(chosen.pilotUserId, actor)
  assert.deepEqual(parseVideoPostSettings(JSON.parse(JSON.stringify(chosen))), chosen)
  assert.equal(applyVideoPostPilot(chosen, undefined, 'worker').enabled, true)
  assert.equal(resolveVideoPostPolicy(applyVideoPostPilot(chosen, undefined, 'worker'), envelope)?.enabled, true)
  assert.equal(applyVideoPostPilot(chosen, undefined, {userId: actor, privatePost: true}).enabled, true)
  assert.equal(applyVideoPostPilot(chosen, undefined, {userId: actor, privatePost: false}).enabled, false)
  assert.equal(applyVideoPostPilot(chosen, undefined, {userId: 'ordinary-member'}).enabled, false)
  assert.deepEqual(parseAdminVideoPostSettings({...fresh, pilotForCurrentAdmin: false}, actor), fresh)
  assert.throws(() => parseAdminVideoPostSettings({...fresh, pilotUserId: 'another-user-23'}, actor), /invalid_settings/)
  assert.throws(() => parseAdminVideoPostSettings({...fresh, enabled: true, pilotForCurrentAdmin: true}, actor), /invalid_settings/)
  assert.throws(() => parseAdminVideoPostSettings({...DEFAULT_VIDEO_POST_SETTINGS, pilotForCurrentAdmin: true}, actor), /invalid_settings/)
})
