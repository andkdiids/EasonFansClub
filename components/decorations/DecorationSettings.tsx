'use client'

import Link from 'next/link'
import { decorationDensities, defaultDecorationPreference } from '@/lib/site-decoration'
import { decorationInput, useDecoration } from './DecorationProvider'

const densityLabels={LIGHT:'轻量',STANDARD:'标准',RICH:'浓郁'}

export function DecorationSettings() {
  const settings=useDecoration()
  if(!settings?.viewerId) return null
  const {snapshot,change,status,message}=settings
  const {preference,activePack,availablePacks,assets}=snapshot
  const current=decorationInput(preference)
  const restore=() => change({...decorationInput(defaultDecorationPreference),mode:'CLASSIC'})
  return <main className="sd-tool sd-user-settings">
    <Link className="sd-back" href="/profile">← 返回个人设置</Link>
    <header className="sd-tool-heading"><h1>主题装扮</h1><p>当前：{activePack?.name ?? '经典默认'}</p></header>
    <div className="sd-theme-choices" role="group" aria-label="可用主题">
      <button type="button" className="sd-theme-choice" aria-pressed={preference.mode==='CLASSIC'} onClick={()=>change({...current,mode:'CLASSIC'})}>
        <span className="sd-classic-cover" aria-hidden="true"><b>E</b></span>
        <span><strong>经典默认</strong>{!activePack && <small>当前显示</small>}</span>
      </button>
      {availablePacks.map((pack)=>{
        const cover=assets.find((asset)=>asset.id===pack.coverAssetId)
        return <button type="button" key={pack.id} className="sd-theme-choice" aria-pressed={preference.mode==='PACK'&&preference.packId===pack.id} onClick={()=>change({...current,mode:'PACK',packId:pack.id})}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <span className="sd-theme-cover">{cover&&<img src={cover.url} alt="" />}</span>
          <span><strong>{pack.name}</strong><small>{activePack?.id===pack.id?'限定 · 当前显示':'限定主题'}</small></span>
          {pack.description&&<span className="sd-theme-summary">{pack.description}</span>}
        </button>
      })}
    </div>
    <section className="sd-user-controls" aria-label="显示选项">
      <h2>显示选项</h2>
      <label><span>跟随节日默认装扮</span><input type="checkbox" checked={preference.mode==='AUTO'} onChange={(event)=>change({...current,mode:event.target.checked?'AUTO':'CLASSIC'})} /></label>
      {([['snow','飘雪'],['lights','灯串动画'],['nav','导航栏装饰']] as const).map(([key,label])=><label key={key}><span>{label}</span><input type="checkbox" checked={preference[key]} onChange={(event)=>change({...current,[key]:event.target.checked})} /></label>)}
      <label><span>特效强度</span><select value={preference.density} onChange={(event)=>change({...current,density:event.target.value as keyof typeof densityLabels})}>{decorationDensities.map((value)=><option key={value} value={value}>{densityLabels[value]}</option>)}</select></label>
    </section>
    <footer className="sd-user-footer">
      <span role="status">{status==='saving'?'正在保存…':status==='error'?message:'装扮和网站深浅模式独立设置。'}</span>
      <button type="button" onClick={restore}>恢复经典默认</button>
    </footer>
  </main>
}
