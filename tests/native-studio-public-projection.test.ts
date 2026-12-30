import assert from 'node:assert/strict'
import test from 'node:test'
import { publicBeadProjectData } from '../lib/studio/beads/public-data'
import { ownedStudioPhysicalCoverKey, parseStudioPhysicalCover } from '../lib/studio/physical-cover'
import { PUBLIC_COS_HOST } from '../lib/media-url'

test('native public bead projection omits hidden reference, editor completion and arbitrary legacy settings', () => {
  const data = publicBeadProjectData({
    version: 1, tool: 'beads',
    pattern: { width: 2, height: 2, cells: [0, -1, 0, 0], palette: [{ code: 'A1', hex: '#FF0000' }] },
    completed: [0], settings: { privateUrl: 'SECRET', brightness: 3 },
    referenceImage: { url: 'https://fixture.invalid/SECRET', naturalWidth: 777, transform: { x: 19 } },
    layers: { activeLayerId: 'reference', layers: [{ id: 'reference', imageUrl: 'https://fixture.invalid/SECRET', naturalWidth: 777 }] },
  })
  assert.ok(data)
  assert.equal(data.version, 2)
  assert.deepEqual(data.pattern.cells, [0, -1, 0, 0])
  assert.equal(data.settings.brightness, 3)
  assert.deepEqual(data.completed, [])
  assert.equal(data.layers.activeLayerId, 'beads')
  assert.ok(data.layers.layers.some(layer => layer.kind==='reference-image' && layer.imageUrl===null))
  assert.doesNotMatch(JSON.stringify(data), /SECRET|privateUrl|naturalWidth/)
  assert.equal(publicBeadProjectData({ tool: 'avatar-frame', version: 1 }), null)
})

test('new native physical cover must be the authenticated uploaded object key, not arbitrary COS media', () => {
  const name='aabbccdd-1122-3344-5566-001122334455.webp', key='studio/physical-covers/owner-a/'+name
  const value='https://'+PUBLIC_COS_HOST+'/'+key
  assert.equal(ownedStudioPhysicalCoverKey(value,'owner-a'),key)
  assert.equal(ownedStudioPhysicalCoverKey(value,'owner-b'),null)
  for (const url of [value+'?token=x',value+'#x',value.replace('https:','http:'),value.replace(PUBLIC_COS_HOST,'other.cos.ap-guangzhou.myqcloud.com'),value.replace('owner-a','owner%2Da'),value.replace('physical-covers','references')]) assert.equal(ownedStudioPhysicalCoverKey(url,'owner-a'),null)
  const parsed=parseStudioPhysicalCover('/cos/'+key)
  assert.ok(parsed.valid && parsed.value)
  assert.equal(ownedStudioPhysicalCoverKey(parsed.value,'owner-a'),key)
})
