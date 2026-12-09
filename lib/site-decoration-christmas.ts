import type { DecorationAssetPlacement, DecorationPack } from './site-decoration'

export const christmasAssetNames: Record<string,string> = {
  'christmas-cover':'圣诞封面','christmas-pine':'松枝','christmas-holly':'冬青浆果','christmas-lights':'暖光灯串',
  'christmas-cap':'绒布圣诞帽','christmas-snow-edge':'积雪边缘','christmas-ornament':'复古挂球',
  'christmas-gifts':'牛皮纸礼物','christmas-bell':'铃铛','christmas-tree':'冬日松树','christmas-flake':'雪花',
}

function placement(assetId:string,width:number,height:number,more:Partial<DecorationAssetPlacement>={}): DecorationAssetPlacement {
  return {assetId,width,height,scale:1,x:0,y:0,opacity:.82,layer:'EDGE',animation:'NONE',devices:['DESKTOP','MOBILE'],
    schemes:['DAY','MIDNIGHT'],category:'NAV',...more}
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
      'desktop-topbar': [
        placement('christmas-pine',325,54,{x:6,y:-17,opacity:.78,devices:['DESKTOP']}),
        placement('christmas-lights',308,36,{x:24,y:-15,opacity:.84,devices:['DESKTOP'],category:'LIGHTS',animation:'TWINKLE'}),
      ],
      'desktop-sidebar':[placement('christmas-gifts',66,47,{x:-4,y:6,devices:['DESKTOP'],opacity:.72})],
      'desktop-logo':[placement('christmas-cap',34,23,{x:7,y:1,devices:['DESKTOP'],layer:'FRONT',opacity:.94})],
      'desktop-quick-links':[placement('christmas-holly',31,22,{x:-37,y:0,devices:['DESKTOP'],opacity:.62})],
      'mobile-topbar':[
        placement('christmas-pine',112,27,{x:0,y:-8,devices:['MOBILE'],opacity:.83}),
        placement('christmas-snow-edge',61,13,{x:17,y:-2,devices:['MOBILE'],opacity:.62}),
      ],
      'mobile-bottom-nav':[placement('christmas-snow-edge',49,13,{x:2,y:-2,devices:['MOBILE'],opacity:.7})],
      ecenter:[placement('christmas-bell',36,31,{x:-42,y:8,opacity:.7})],
      'friend-dock':[placement('christmas-holly',25,18,{x:-16,y:-2})],
      'back-to-top':[placement('christmas-snow-edge',26,13,{x:-5,y:0})],
      home:[placement('christmas-tree',150,184,{x:-12,y:12,category:'OTHER',opacity:.78}),placement('christmas-gifts',67,48,{x:-94,y:94,devices:['DESKTOP'],category:'OTHER',opacity:.8})],
      background:[placement('christmas-ornament',95,109,{x:8,y:-13,devices:['DESKTOP'],category:'OTHER',opacity:.13,layer:'BACK',animation:'SWAY'})],
      'card-corner':[placement('christmas-holly',32,26,{x:-6,y:6,category:'OTHER',opacity:.59})],
      'dialog-corner':[placement('christmas-ornament',35,45,{x:-14,y:-4,category:'OTHER',opacity:.67})],
      loading:[placement('christmas-flake',29,29,{x:-14,y:10,category:'OTHER',opacity:.68})],
      effect:[placement('christmas-flake',18,18,{category:'SNOW',animation:'SNOW',opacity:.85})],
    },
  }
}
