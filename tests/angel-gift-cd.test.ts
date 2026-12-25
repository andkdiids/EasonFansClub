import assert from 'node:assert/strict'
import test from 'node:test'
import { cdHighestTier, cdPrizeTierLabel, cdRevealStyle, cdTiming, DEFAULT_CD_THEME, isHiddenCdBadge, isVisibleCdPrize, parseCdVisual, readCdVisual, sortCdPrizes, type CdPrize } from '../lib/angel-gift-cd'

test('default CD visual is backwards compatible and independent of pricing/odds', () => {
  assert.deepEqual(readCdVisual(null).theme,DEFAULT_CD_THEME)
  assert.deepEqual(readCdVisual({theme:{density:'invalid'}}).theme,DEFAULT_CD_THEME)
  const parsed=parseCdVisual({drawCost:0,probabilityPublic:true,theme:{label:'Recording Sessions I',material:'cherry'},sleeves:{'prize-1':{rarity:'purple',weight:999}}})
  assert.equal(parsed.theme.label,'Recording Sessions I')
  assert.equal(parsed.sleeves['prize-1'].rarity,'purple')
  assert.equal('drawCost' in parsed,false)
  assert.equal('weight' in parsed.sleeves['prize-1'],false)
})

test('theme, sleeves and animation values are bounded, with existing public image URL compatibility', () => {
  const valid=parseCdVisual({theme:{background:'#403237',backgroundImage:'/media/art.png',mysteryCover:'https://media.ecfc.fans/media/art.png',brightness:.75},sleeves:{p:{rarity:'gold',background:'#a0459a',album:'Explicit metadata',order:-2}}})
  assert.equal(valid.theme.brightness,.75)
  assert.equal(valid.sleeves.p.order,-2)
  for (const input of [
    {theme:{brightness:8}}, {theme:{density:3.1}}, {theme:{goldHoldMs:0}},
    {theme:{background:'not-a-color'}}, {theme:{backgroundImage:'http://insecure.invalid/art.png'}},
    {sleeves:{p:{rarity:'ultra'}}}, {sleeves:{p:{song:'line\nbreak'}}},
  ]) {
    assert.throws(()=>parseCdVisual(input))
  }
  assert.throws(()=>parseCdVisual(JSON.parse('{"sleeves":{"__proto__":{"rarity":"gold"}}}')))
})

test('CD shelf never reveals hidden badges; visual order and highest tier do not reorder the real draw', () => {
  const isPublic={type:'BADGE',badge:{visibility:'PUBLIC'},weight:25}
  assert.equal(isVisibleCdPrize(isPublic),true)
  assert.equal(isVisibleCdPrize({...isPublic,isHidden:true}),false)
  assert.equal(isVisibleCdPrize({...isPublic,badge:{visibility:'SECRET'}}),false)
  assert.equal(isVisibleCdPrize({...isPublic,badge:{locked:true}}),false)
  assert.equal(isVisibleCdPrize({...isPublic,enabled:false}),false)
  assert.equal(isVisibleCdPrize({...isPublic,weight:0}),false)
  assert.equal(isVisibleCdPrize({type:'POINTS',weight:75}),true)
  const actual:CdPrize[]=[{id:'a',title:'A',type:'BADGE',rarity:'gold'},{id:'b',title:'B',type:'POINTS',rarity:'white',sleeve:{rarity:'white',background:'',spine:'',album:'',song:'',order:-1}}]
  assert.deepEqual(sortCdPrizes(actual).map(x=>x.id),['b','a'])
  assert.deepEqual(actual.map(x=>x.id),['a','b'])
  assert.equal(cdHighestTier(actual),'gold')
  assert.equal(cdHighestTier([]),'white')
  for (const tier of ['white','blue','purple','gold'] as const) {
    const timing=cdTiming(DEFAULT_CD_THEME,tier)
    assert.ok(timing.flip<timing.extraction&&timing.extraction<timing.warm&&timing.warm<=timing.reveal&&timing.reveal<timing.open&&timing.open<timing.disc&&timing.disc<timing.launch&&timing.launch<timing.end)
    assert.ok(timing.open-timing.reveal>.23,'rarity color must hold longer than the worst allowed render step')
    if(tier==='gold')assert.ok(timing.reveal-timing.warm>.8&&timing.end>=5&&timing.end<=6)
    else assert.ok(timing.end>=3.8&&timing.end<=4.5)
  }
})

test('an authoritative hidden receipt changes presentation only and leaves every actual award tier/order untouched', () => {
  const white: CdPrize = { id:'white-hidden', title:'Sample A', type:'BADGE', rarity:'white', isHiddenBadge:true }
  const purple: CdPrize = { id:'purple', title:'Sample B', type:'BADGE', rarity:'purple' }
  const points: CdPrize = { id:'points', title:'Hidden words are not authority', type:'POINTS', rarity:'blue', isHiddenBadge:true }
  assert.equal(isHiddenCdBadge(white),true)
  assert.equal(isHiddenCdBadge(points),false)
  assert.equal(cdPrizeTierLabel(white),'隐藏款')
  assert.equal(cdPrizeTierLabel(purple),'史诗')
  assert.equal(cdPrizeTierLabel(points),'稀有')
  assert.deepEqual(cdRevealStyle([purple,white,points]),{hidden:true,tier:'gold'})
  assert.deepEqual(cdRevealStyle([purple,points]),{hidden:false,tier:'purple'})
  assert.equal(white.rarity,'white')
  assert.equal(purple.rarity,'purple')
})
