import assert from 'node:assert/strict'
import test from 'node:test'
import { EDITOR_FRAME_PLACEMENT, emptyFrameDocument, parseFrameDocument, type FrameLayer } from '../lib/studio/frame-document'
import { hitFrameLayer, layerDisplaySize, reorderFrameLayer, transformFrameLayer } from '../lib/studio/frame-workspace-geometry'
import { resolveAvatarFrameForAvatar, resolveAvatarFramePreview } from '../lib/avatar-frame'

function layer(id: string, overrides: Partial<FrameLayer> = {}): FrameLayer {
  return { id, assetId:id, kind:'BODY', name:id, x:512, y:512, scale:1, opacity:1, rotation:0, visible:true, locked:false, ...overrides }
}

test('paint bounds match V1 fit for landscape PNG and auto-crop, with independent decoration geometry', () => {
  const image={width:1024,height:512}
  assert.deepEqual(layerDisplaySize(layer('base'),image,'FREE_PNG'),{width:1024,height:512})
  assert.deepEqual(layerDisplaySize(layer('base'),image,'AUTO_CROP'),{width:2048,height:1024})
  assert.deepEqual(layerDisplaySize(layer('deco',{kind:'DECORATION',scale:.25}),image,'AUTO_CROP'),{width:256,height:128})
})
test('rotated, topmost visible and unlocked layer is selected, not a hidden/locked decoration', () => {
  const layers = [layer('base'),layer('turned',{kind:'DECORATION',rotation:90,scale:.25}),layer('hide',{visible:false}),layer('lock',{locked:true})]
  const assets=new Map(layers.map(item=>[item.assetId,{width:512,height:100}]))
  assert.equal(hitFrameLayer(layers,assets,'FREE_PNG',{x:519,y:580})?.id,'turned')
  assert.equal(hitFrameLayer(layers,assets,'FREE_PNG',{x:750,y:512})?.id,'base')
})
test('drag snaps to center and bounds, resize preserves ratio, rotate crosses signed angle boundary', () => {
  const q=layer('a',{x:495,y:513})
  assert.deepEqual(transformFrameLayer(q,'move',{x:0,y:0},{x:15,y:1},4),{x:512,y:512})
  assert.deepEqual(transformFrameLayer(q,'move',{x:0,y:0},{x:-99999,y:99999},0),{x:-4096,y:5120})
  assert.equal(transformFrameLayer(q,'resize',{x:505,y:513},{x:515,y:513},0).scale,2)
  const angle=transformFrameLayer(q,'rotate',{x:485,y:514},{x:485,y:512},0).rotation!
  assert.ok(angle>10&&angle<12)
})
test('moving a layer changes the render array without moving locked layers or altering document shape', () => {
  const nodes=[layer('base'),layer('top',{kind:'DECORATION'}),layer('locked',{kind:'DECORATION',locked:true})]
  assert.equal(reorderFrameLayer(nodes,'base','locked'),nodes)
  assert.equal(reorderFrameLayer(nodes,'locked','top'),nodes)
  const reordered=reorderFrameLayer(nodes,'base','top')
  assert.deepEqual(reordered.map(row=>row.id),['top','base','locked'])
  assert.deepEqual(parseFrameDocument({...emptyFrameDocument(),layers:reordered}),{...emptyFrameDocument(),layers:reordered})
})
test('all wearable sizes share the exact placement used in the editor and final product', () => {
  for(const size of [36,48,64,96,160]){
    const box=resolveAvatarFramePreview(size,EDITOR_FRAME_PLACEMENT)
    assert.ok(Math.abs(box.avatarSize - size*.8)<.01)
    assert.ok(Math.abs(box.avatarLeft - size*.1)<.01)
    assert.ok(Math.abs(resolveAvatarFrameForAvatar(box.avatarSize,EDITOR_FRAME_PLACEMENT).frameSize - size)<.01)
  }
})
