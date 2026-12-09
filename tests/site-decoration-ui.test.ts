import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import test from 'node:test'
import {builtinDecorationAssets,decorationSlots,parseDecorationPack} from '../lib/site-decoration'
import {christmasDecorationDraft} from '../lib/site-decoration-christmas'

test('Christmas template uses every slot and only original registered asset files; it starts as a draft',()=>{
  const pack=christmasDecorationDraft(new Date('2026-12-15T13:00:00Z'))
  // Exclusive midnight in Beijing: the entire Dec 31 23:59 local minute remains available.
  assert.equal(pack.endsAt,'2026-12-31T16:00:00.000Z')
  assert.equal(pack.status,'DRAFT')
  assert.deepEqual(parseDecorationPack(pack),pack)
  assert.deepEqual(Object.keys(pack.slots).sort(),[...decorationSlots].sort())
  for(const asset of Object.values(builtinDecorationAssets)){
    assert.ok(existsSync('public'+asset))
    const graphic=readFileSync('public'+asset,'utf8')
    assert.match(graphic,/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox=/)
    assert.doesNotMatch(graphic,/<script|foreignObject|https?:[^"]*\.(?:jpg|svg|png)/i)
  }
})

test('only persistent root mounts the live effect, with layouts and global theme segregated',()=>{
  const read=(name:string)=>readFileSync(name,'utf8')
  assert.match(read('app/layout.tsx'),/<DecorationProvider[\s\S]+?<DecorationSnow \/>/)
  assert.equal((read('app/layout.tsx').match(/<DecorationSnow \/>/g)??[]).length,1)
  assert.match(read('app/site-decoration.css'),/pointer-events:none!important/)
  const snow=read('components/decorations/DecorationSnow.tsx')
  assert.match(snow,/2_400_000/)
  assert.match(snow,/cancelAnimationFrame/)
  assert.match(snow,/prefers-reduced-motion/)
  assert.match(snow,/visibilitychange/)
  assert.match(snow,/target\.width=1;target\.height=1/)
  assert.doesNotMatch(read('components/decorations/DecorationProvider.tsx'),/document\.documentElement|localStorage\.setItem\('ecfc-theme'/)
  assert.match(read('components/decorations/DecorationAdmin.tsx'),/<DecorationSlot name=\{name\}/)
})
