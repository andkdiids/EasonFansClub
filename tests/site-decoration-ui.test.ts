import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import test from 'node:test'
import {builtinDecorationAssets,parseDecorationPack} from '../lib/site-decoration'
import {applyChristmasArtwork,christmasDecorationDraft} from '../lib/site-decoration-christmas'

test('Christmas uses contrast-safe registered artwork, integrated navigation and one dialog accent; it starts as a draft',()=>{
  const pack=christmasDecorationDraft(new Date('2026-12-15T13:00:00Z'))
  // Exclusive midnight in Beijing: the entire Dec 31 23:59 local minute remains available.
  assert.equal(pack.endsAt,'2026-12-31T16:00:00.000Z')
  assert.equal(pack.status,'DRAFT')
  assert.deepEqual(parseDecorationPack(pack),pack)
  assert.equal(pack.slots['desktop-logo']?.[0].assetId,'christmas-v2-cap')
  assert.equal(pack.slots['mobile-logo']?.[0].assetId,'christmas-v2-cap')
  assert.deepEqual(pack.slots['desktop-topbar']?.map(row=>row.assetId),['christmas-v2-nav','christmas-v2-tail'])
  assert.equal(pack.slots['mobile-topbar']?.[0].assetId,'christmas-v2-nav')
  assert.equal(pack.slots['dialog-corner'],undefined)
  assert.equal(pack.slots.ecenter?.length,1)
  const custom={...pack.slots.ecenter![0],assetId:'asset-0123456789abcdef0123456789abcdef'}
  const updated=applyChristmasArtwork({...pack, name:'保留名称',revision:4,slots:{...pack.slots,ecenter:[custom]}})
  assert.equal(updated.name,'保留名称')
  assert.equal(updated.revision,4)
  assert.equal(updated.endsAt,pack.endsAt)
  assert.equal(updated.slots.ecenter?.[0].assetId,custom.assetId)
  for(const asset of Object.values(builtinDecorationAssets)){
    assert.ok(existsSync('public'+asset))
    const graphic=readFileSync('public'+asset,'utf8')
    assert.match(graphic,/<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"[^>]*viewBox=/)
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

test('sitewide layout uses public shell state and hides ordinary activation entry; control is admin only',()=>{
  const read=(name:string)=>readFileSync(name,'utf8')
  assert.match(read('app/layout.tsx'),/readSitewideDecoration\(\)/)
  assert.match(read('app/layout.tsx'),/personalPreference=\{decorationControls\} sitewide/)
  const api=read('app/api/site-decoration/route.ts')
  assert.doesNotMatch(api,/requireUser|requireAdmin|async function PATCH/)
  assert.match(read('app/api/admin/decoration/route.ts'),/requireAdmin\('site_config_manage'\)/)
  assert.match(read('components/decorations/DecorationAdmin.tsx'),/应用到全站/)
  assert.match(read('components/layout/Topbar.tsx'),/name="mobile-logo"/)
  assert.doesNotMatch(read('components/layout/Topbar.tsx'),/href="\/settings\/decoration"/)
  assert.doesNotMatch(read('components/layout/Sidebar.tsx'),/href="\/settings\/decoration"/)
})
