import type { DecorationAssetPlacement, DecorationPack } from './site-decoration'

export const christmasAssetNames: Record<string,string> = {
  'christmas-cover':'圣诞封面','christmas-pine':'松枝','christmas-holly':'冬青浆果','christmas-lights':'暖光灯串',
  'christmas-cap':'绒布圣诞帽','christmas-snow-edge':'积雪边缘','christmas-ornament':'复古挂球',
  'christmas-gifts':'牛皮纸礼物','christmas-bell':'铃铛','christmas-tree':'冬日松树','christmas-flake':'雪花',
  'christmas-v6-beam':'胡桃木顶栏','christmas-v6-cap':'平沿圣诞帽','christmas-v7-desktop-a-face':'桌面松枝与铃铛','christmas-v7-desktop-b-face':'桌面松枝绕束','christmas-v7-mobile-face':'手机松枝与铃铛','christmas-v3-bottom':'底边冬青灯带','christmas-v3-notch':'底边灯线',
  'christmas-v2-nav':'松枝暖灯铃铛','christmas-v2-tail':'暖灯松枝延伸','christmas-v2-cap':'红绒圣诞帽','christmas-v2-garland':'冬青花环带','christmas-v2-hero':'冬日松树与礼物','christmas-v2-accent':'节日挂饰组合',
}

function placement(assetId:string,width:number,height:number,more:Partial<DecorationAssetPlacement>={}): DecorationAssetPlacement {
  return {assetId,width,height,scale:1,x:0,y:0,opacity:.82,layer:'EDGE',animation:'NONE',devices:['DESKTOP','MOBILE'],
    schemes:['DAY','MIDNIGHT'],category:'NAV',...more}
}

const v2RailSlots = {
  'desktop-logo':[placement('christmas-v2-cap',29,21,{x:0,y:0,devices:['DESKTOP'],layer:'FRONT',opacity:1})],
  'mobile-logo':[placement('christmas-v2-cap',25,18,{x:0,y:0,devices:['MOBILE'],layer:'FRONT',opacity:1})],
  'desktop-topbar':[
    placement('christmas-v2-nav',520,36,{devices:['DESKTOP'],category:'LIGHTS',animation:'TWINKLE',opacity:.95}),
    placement('christmas-v2-tail',224,27,{devices:['DESKTOP'],category:'LIGHTS',animation:'TWINKLE',opacity:.84}),
  ],
  'mobile-topbar':[placement('christmas-v2-nav',520,21,{devices:['MOBILE'],category:'LIGHTS',animation:'TWINKLE',opacity:.92})],
  'mobile-bottom-nav':[placement('christmas-v2-garland',185,25,{devices:['MOBILE'],opacity:.88})],
} satisfies DecorationPack['slots']

const v7RailSlots = {
  'desktop-logo':[placement('christmas-v6-cap',29,21,{x:0,y:0,devices:['DESKTOP'],layer:'FRONT',opacity:1})],
  'mobile-logo':[placement('christmas-v6-cap',25,18,{x:0,y:0,devices:['MOBILE'],layer:'FRONT',opacity:1})],
  'desktop-topbar':[
    placement('christmas-v6-beam',768,58,{devices:['DESKTOP'],layer:'BACK',opacity:1}),
    placement('christmas-v7-desktop-a-face',181,83,{devices:['DESKTOP'],layer:'FRONT',category:'LIGHTS',opacity:1}),
    placement('christmas-v7-desktop-b-face',156,83,{devices:['DESKTOP'],layer:'FRONT',category:'LIGHTS',opacity:1}),
  ],
  'mobile-topbar':[
    placement('christmas-v6-beam',430,56,{devices:['MOBILE'],layer:'BACK',opacity:1}),
    placement('christmas-v7-mobile-face',109,78,{devices:['MOBILE'],layer:'FRONT',category:'LIGHTS',opacity:1}),
  ],
  'mobile-bottom-nav':[
    placement('christmas-v3-bottom',220,17,{devices:['MOBILE'],category:'LIGHTS',opacity:.98}),
    placement('christmas-v3-notch',94,18,{devices:['MOBILE'],opacity:.92}),
  ],
} satisfies DecorationPack['slots']

const stockDockAccent = placement('christmas-v2-accent',30,20,{opacity:.82})
const stockPanelRim = placement('christmas-v9-panel-top',46,25,{opacity:1})
const v9RailSlots = {
  'desktop-logo':v7RailSlots['desktop-logo'],
  'mobile-logo':v7RailSlots['mobile-logo'],
  'desktop-topbar':[placement('christmas-v9-garland-desktop',768,46,{devices:['DESKTOP'],category:'LIGHTS',opacity:1})],
  'mobile-topbar':[placement('christmas-v9-garland-mobile',390,35,{devices:['MOBILE'],category:'LIGHTS',opacity:1})],
  'mobile-bottom-nav':[placement('christmas-v9-snow',220,18,{devices:['MOBILE'],opacity:1})],
} satisfies DecorationPack['slots']

const holidayRailSlots = {
  ...v9RailSlots,
  'desktop-topbar':[placement('christmas-v10-walnut',768,58,{devices:['DESKTOP'],layer:'BACK',opacity:1}),placement('christmas-v10-garland-desktop',768,46,{devices:['DESKTOP'],category:'LIGHTS',opacity:1})],
  'mobile-topbar':[placement('christmas-v10-walnut',430,56,{devices:['MOBILE'],layer:'BACK',opacity:1}),placement('christmas-v10-garland-mobile',390,35,{devices:['MOBILE'],category:'LIGHTS',opacity:1})],
} satisfies DecorationPack['slots']

const reconstructionV4Slots = {
  ...holidayRailSlots,
  'desktop-topbar':[placement('christmas-v4-wood',768,58,{devices:['DESKTOP'],layer:'BACK',opacity:1}),placement('christmas-v4-top-snow',768,12,{devices:['DESKTOP'],layer:'EDGE',opacity:1}),placement('christmas-v4-pine',420,42,{devices:['DESKTOP'],layer:'FRONT',category:'LIGHTS',opacity:1}),placement('christmas-v4-bow',74,46,{devices:['DESKTOP'],layer:'FRONT',opacity:1})],
  'mobile-topbar':[placement('christmas-v4-wood',768,58,{devices:['MOBILE'],layer:'BACK',opacity:1}),placement('christmas-v4-top-snow',768,12,{devices:['MOBILE'],layer:'EDGE',opacity:1}),placement('christmas-v4-pine',420,42,{devices:['MOBILE'],layer:'FRONT',category:'LIGHTS',opacity:1}),placement('christmas-v4-bow',74,46,{devices:['MOBILE'],layer:'FRONT',opacity:1})],
  'mobile-bottom-nav':[placement('christmas-v4-dock',220,70,{devices:['MOBILE'],layer:'BACK',opacity:1}),placement('christmas-v4-bottom-snow',220,14,{devices:['MOBILE'],opacity:1})],
} satisfies DecorationPack['slots']

/** Upgrade only unmodified stock rails in the existing official pack; no persistence writes. */
export function resolveOfficialChristmasRailArtwork(pack: DecorationPack): DecorationPack {
  if (pack.id !== 'merry-christmas') return pack
  const slots = { ...pack.slots }
  for (const slot of Object.keys(v2RailSlots) as (keyof typeof v2RailSlots)[]) {
    const current = slots[slot]
    if (current && [v2RailSlots[slot], v7RailSlots[slot], v9RailSlots[slot], holidayRailSlots[slot]].some(stock => stock.length===current.length && current.every((item,index)=>samePlacement(item,stock[index])))) {
      slots[slot] = reconstructionV4Slots[slot]
    }
  }
  const dock = slots['friend-dock']
  if (dock?.length===1 && samePlacement(dock[0], stockDockAccent)) slots['friend-dock']=[stockDockAccent,stockPanelRim]
  return { ...pack, slots }
}

function samePlacement(a: DecorationAssetPlacement, b: DecorationAssetPlacement) {
  return a.assetId === b.assetId && a.width === b.width && a.height === b.height && a.scale === b.scale &&
    a.x === b.x && a.y === b.y && a.opacity === b.opacity && a.layer === b.layer && a.animation === b.animation &&
    a.category === b.category && a.devices.join(',') === b.devices.join(',') && a.schemes.join(',') === b.schemes.join(',')
}

// This creates a draft only. Dates, audience and default remain under the existing admin controls.
export function christmasDecorationDraft(now=new Date()):DecorationPack {
  const start = new Date(now.getTime())
  const year = Number(new Intl.DateTimeFormat('en',{year:'numeric',timeZone:'Asia/Shanghai'}).format(start))
  const end = new Date(Date.UTC(year,11,31,16,0,0))
  if (end<=start) end.setUTCFullYear(year+1)
  return {
    id:'merry-christmas',revision:0,name:'圣诞快乐',description:'一枝松绿，一盏暖灯。圣诞快乐，Merry Christmas。',
    coverAssetId:'christmas-cover',status:'DRAFT',startsAt:start.toISOString(),endsAt:end.toISOString(),eligibility:{type:'PUBLIC'},endBehavior:'CLASSIC',
    slots:{
      ...reconstructionV4Slots,
      ecenter:[placement('christmas-v2-accent',51,34,{devices:['MOBILE'],opacity:.84})],
      'friend-dock':[stockDockAccent,stockPanelRim],
      home:[placement('christmas-v2-hero',250,205,{opacity:.88,category:'OTHER'})],
      effect:[placement('christmas-flake',18,18,{category:'SNOW',animation:'SNOW',opacity:.92})],
    },
  }
}

/** Only the official pack can explicitly adopt refreshed built-ins. Preserve custom uploads and non-layout settings. */
export function applyChristmasArtwork(pack: DecorationPack): DecorationPack {
  if (pack.id !== 'merry-christmas') return pack
  const updated = christmasDecorationDraft().slots
  const slots = { ...pack.slots }
  const replaced = ['desktop-topbar','mobile-topbar','desktop-logo','mobile-logo','desktop-sidebar','desktop-quick-links',
    'mobile-bottom-nav','ecenter','friend-dock','back-to-top','home','background','card-corner','dialog-corner','loading','effect'] as const
  for (const slot of replaced) {
    const custom = (pack.slots[slot] ?? []).filter(row => !row.assetId.startsWith('christmas-'))
    const available = (slot === 'effect' ? 1 : 4) - custom.length
    const choices = [...custom, ...(updated[slot] ?? []).slice(0, Math.max(0, available))]
    if (choices.length) slots[slot] = choices
    else delete slots[slot]
  }
  return { ...pack, slots }
}
