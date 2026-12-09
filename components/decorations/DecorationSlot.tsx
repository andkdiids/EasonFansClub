'use client'

import type { CSSProperties } from 'react'
import { builtinDecorationAssets, type DecorationSlot as Slot } from '@/lib/site-decoration'
import { useDecoration } from './DecorationProvider'
import { SeasonalHeaderSearchCutout } from './SeasonalHeaderSearchCutout'
import { SeasonalDockExterior } from './SeasonalDockExterior'

const navSlots:readonly Slot[] = ['desktop-topbar','desktop-logo','desktop-sidebar','desktop-quick-links','mobile-topbar','mobile-logo','mobile-bottom-nav','ecenter','friend-dock','back-to-top']
// A built-in front placement has a matching rear section. Both share one position;
// the real opaque beam is painted between them in the seasonal topbar only.
const wrapRearByFace: Record<string,string> = {
  'christmas-v7-desktop-a-face':builtinDecorationAssets['christmas-v7-desktop-a-rear'],
  'christmas-v7-desktop-b-face':builtinDecorationAssets['christmas-v7-desktop-b-rear'],
  'christmas-v7-mobile-face':builtinDecorationAssets['christmas-v7-mobile-rear'],
}
export function DecorationSlot({ name, previewDevice, previewScheme }: Readonly<{name:Slot;previewDevice?:'DESKTOP'|'MOBILE';previewScheme?:'DAY'|'MIDNIGHT'}>) {
  const config = useDecoration()
  const pack = config?.snapshot.activePack
  const controls = config?.snapshot.preference
  if (!config || !pack || !controls || name === 'effect' || (!controls.nav && navSlots.includes(name))) return null
  const assets = pack.slots[name]?.filter((entry) =>
    (entry.category !== 'NAV' || controls.nav) && (entry.category !== 'SNOW' || controls.snow) &&
    (!previewDevice || entry.devices.includes(previewDevice)) && (!previewScheme || entry.schemes.includes(previewScheme)))
  if (!assets?.length) return null
  const computed = assets.flatMap((entry,index) => {
    const asset = config.snapshot.assets.find((candidate)=>candidate.id===entry.assetId)
    if (!asset) return []
    const vintagePine = entry.assetId === 'christmas-v4-pine'
    const fitMobilePine = vintagePine && name==='mobile-topbar'
    const pairedGarlands = name==='desktop-topbar' && (entry.assetId==='christmas-v10-garland-desktop' || vintagePine)
    const isRailTile = entry.assetId === 'christmas-v3-bottom'
    const matchingRear = (name === 'mobile-topbar' || name === 'desktop-topbar') ? wrapRearByFace[entry.assetId] : undefined
    const glints = controls.lights && controls.density !== 'LIGHT' ? ({'christmas-v4-pine':builtinDecorationAssets['christmas-v4-pine-glints'],'christmas-v10-garland-desktop':builtinDecorationAssets['christmas-v10-garland-desktop-glints'],'christmas-v10-garland-mobile':builtinDecorationAssets['christmas-v10-garland-mobile-glints'],'christmas-v9-garland-desktop':builtinDecorationAssets['christmas-v9-garland-desktop-glints'],'christmas-v9-garland-mobile':builtinDecorationAssets['christmas-v9-garland-mobile-glints']} as Record<string,string>)[entry.assetId] : undefined
    const panelMarker = entry.assetId === 'christmas-v9-panel-top' && name === 'friend-dock'
    const style = {
      ...(isRailTile ? { backgroundImage: 'url("'+asset.url+'")' } : {}),
      '--sd-width':Math.round(entry.width * entry.scale)+'px',
      '--sd-height':Math.round(entry.height * entry.scale)+'px',
      '--sd-x':entry.x+'px','--sd-y':entry.y+'px','--sd-opacity':entry.opacity,
      '--sd-tier':entry.layer==='BACK' ? 0 : entry.layer==='EDGE' ? 1 : 2,
    } as CSSProperties
    const animation = controls.density === 'LIGHT' || (entry.category === 'LIGHTS' && !controls.lights) ? 'NONE' : entry.animation
    // The same bounded contain canvas is used by production and the editor.
    const planes = matchingRear ? [{plane:'rear',url:matchingRear},{plane:'face',url:asset.url}] : [{plane:undefined,url:asset.url}]
    return planes.map(({plane,url})=><span key={entry.assetId+':'+index+':'+(plane??'single')} className="sd-placement" style={style} data-decoration-asset={entry.assetId} data-decoration-plane={plane} data-decoration-repeat={isRailTile || undefined} data-animation={animation}
      data-desktop={(previewDevice || entry.devices.includes('DESKTOP')) ? 'yes':undefined}
      data-mobile={(previewDevice || entry.devices.includes('MOBILE')) ? 'yes':undefined}
      data-day={(previewScheme || entry.schemes.includes('DAY')) ? 'yes':undefined}
      data-midnight={(previewScheme || entry.schemes.includes('MIDNIGHT')) ? 'yes':undefined}>
      {pairedGarlands ? (['left','right'] as const).map(side=><span key={side} data-decoration-pine-section={side}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="" draggable={false} loading="eager" decoding="async"/>
        {glints&&<span data-decoration-glints style={{backgroundImage:'url("'+glints+'")'}}/>}
      </span>) : fitMobilePine ? <span className="sd-v4-pine-mobile">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="" draggable={false} loading="eager" decoding="async" />
        {glints&&<span data-decoration-glints style={{backgroundImage:'url("'+glints+'")'}} />}
      </span> : <>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {!isRailTile&&!panelMarker&&<img src={url} alt="" draggable={false} loading={name==='home'||name==='background'?'lazy':'eager'} decoding="async" />}
        {glints&&<span data-decoration-glints aria-hidden="true" style={{backgroundImage:'url("'+glints+'")'}}/>}
      </>}
    </span>)
  })
  const exterior = name==='friend-dock' && !previewDevice && !previewScheme && assets.some(entry=>entry.assetId==='christmas-v9-panel-top')
  const searchCutout = (name==='desktop-topbar'||name==='mobile-topbar') && !previewDevice && !previewScheme && assets.some(entry=>entry.assetId==='christmas-v10-garland-desktop'||entry.assetId==='christmas-v4-pine')
  return computed.length ? <><span aria-hidden="true" className="sd-layer" data-decoration-slot={name}>{computed}{searchCutout&&<SeasonalHeaderSearchCutout/>}</span>{exterior&&<SeasonalDockExterior lights={controls.lights} snow={controls.snow}/>}</> : null
}
