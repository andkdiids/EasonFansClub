import assert from 'node:assert/strict'
import test from 'node:test'
import { AVATAR_FRAME_EFFECT_TYPES, normalizeAvatarFrameEffects, getAvatarFrameEffectBudget } from '../lib/avatar-frame-effects'
import { parseTemplateEffects } from '../lib/avatar-frame-effects-server'

test('旧模板保持静态，16 种效果配置经过写入与读出仍保留图层顺序', () => {
  assert.equal(parseTemplateEffects(undefined), undefined)
  assert.equal(normalizeAvatarFrameEffects(null).enabled,false)
  assert.equal(new Set(AVATAR_FRAME_EFFECT_TYPES).size,16)
  const effects=AVATAR_FRAME_EFFECT_TYPES.map((type,i)=>({type,layer:i%2?'BACK':'FRONT',enabled:i!==3}))
  const data=parseTemplateEffects({enabled:true,effects})
  assert.deepEqual(normalizeAvatarFrameEffects(data).effects.map(({type,layer,enabled})=>({type,layer,enabled})),effects)
  assert.equal(parseTemplateEffects({enabled:true,effects:[...effects,effects[0]]}),null)
})
test('不接受外部、脚本、路径穿越或未知粒子，预设参数按安全上限处理',()=>{
  for (const assetUrl of ['javascript:alert(1)','data:image/svg+xml,<svg/>','//evil.invalid/icon.png','/../file.png','https://example.invalid/anim.gif']) {
    assert.equal(parseTemplateEffects({enabled:true,effects:[{type:'COIN_RISE',assetUrl}]}),null)
  }
  assert.equal(parseTemplateEffects({enabled:true,effects:[{type:'UNKNOWN'}]}),null)
  const [item]=normalizeAvatarFrameEffects({enabled:true,effects:[{type:'COIN_RISE',count:100000,opacity:50,color:'url(a)',speed:-1}]}).effects
  assert.ok(item.count!<=24 && item.opacity!<=1 && item.speed!>0)
  assert.match(item.color!,/^#[a-f0-9]+$/i)
  assert.equal(getAvatarFrameEffectBudget('profile','off'),0)
  assert.ok(getAvatarFrameEffectBudget('list','full')<getAvatarFrameEffectBudget('profile','full'))
})
