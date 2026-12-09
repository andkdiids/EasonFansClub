'use client'

import type { CSSProperties } from 'react'
import { builtinDecorationAssets, type DecorationSlot as Slot } from '@/lib/site-decoration'
import { useDecoration } from './DecorationProvider'

const navSlots:readonly Slot[] = ['desktop-topbar','desktop-logo','desktop-sidebar','desktop-quick-links','mobile-topbar','mobile-logo','mobile-bottom-nav','ecenter','friend-dock','back-to-top']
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
    const isRailTile = entry.assetId === 'christmas-v3-bottom'
    const isMobileWrap = name === 'mobile-topbar' && entry.assetId === 'christmas-v4-mobile'
    const style = {
      ...(isRailTile ? { backgroundImage: 'url("'+asset.url+'")' } : {}),
      '--sd-width':Math.round(entry.width * entry.scale)+'px',
      '--sd-height':Math.round(entry.height * entry.scale)+'px',
      '--sd-x':entry.x+'px','--sd-y':entry.y+'px','--sd-opacity':entry.opacity,
      '--sd-tier':entry.layer==='BACK' ? 0 : entry.layer==='EDGE' ? 1 : 2,
    } as CSSProperties
    const animation = controls.density === 'LIGHT' || (entry.category === 'LIGHTS' && !controls.lights) ? 'NONE' : entry.animation
    // The same bounded contain canvas is used by production and the editor.
    return [<span key={entry.assetId+':'+index} className="sd-placement" style={style} data-decoration-asset={entry.assetId} data-decoration-repeat={isRailTile || undefined} data-animation={animation}
      data-desktop={(previewDevice || entry.devices.includes('DESKTOP')) ? 'yes':undefined}
      data-mobile={(previewDevice || entry.devices.includes('MOBILE')) ? 'yes':undefined}
      data-day={(previewScheme || entry.schemes.includes('DAY')) ? 'yes':undefined}
      data-midnight={(previewScheme || entry.schemes.includes('MIDNIGHT')) ? 'yes':undefined}>
      {!isRailTile&&<picture>
        {isMobileWrap&&<source media="(max-width:354px)" srcSet={builtinDecorationAssets['christmas-v4-compact']} />}
        <img src={asset.url} alt="" draggable={false} loading={name==='home'||name==='background'?'lazy':'eager'} decoding="async" />
      </picture>}
    </span>]
  })
  return computed.length ? <span aria-hidden="true" className="sd-layer" data-decoration-slot={name}>{computed}</span> : null
}
