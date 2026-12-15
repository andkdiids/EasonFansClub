'use client'

import Link from 'next/link'
import { useSyncExternalStore } from 'react'
import { readAvatarFrameEffectsPreference, subscribeAvatarFrameEffectsPreference, writeAvatarFrameEffectsPreference, type AvatarFrameEffectsMode } from '@/lib/avatar-frame-effects'
import { defaultDecorationPreference, decorationDensities, type DecorationControls } from '@/lib/site-decoration'
import { useDecoration } from './DecorationProvider'

export function DecorationSettings() {
  const context = useDecoration()
  const effects = useSyncExternalStore(subscribeAvatarFrameEffectsPreference, readAvatarFrameEffectsPreference, () => 'full')
  const pref = context?.snapshot.preference ?? defaultDecorationPreference
  const controls: DecorationControls = { snow: pref.snow, lights: pref.lights, nav: pref.nav, density: pref.density }
  const change = (next: Partial<DecorationControls>) => context?.change({ mode: pref.mode === 'CLASSIC' ? 'CLASSIC' : 'AUTO', ...controls, ...next })
  return <main className="sd-tool"><header className="sd-tool-heading">
    <h1>主题装扮</h1><p>节日装扮由网站统一设置，不用手动开启。这里仅调整你自己的装饰及动效，独立于深浅模式和娱乐天空主题。</p>
    <Link href="/community">返回首页</Link>
  </header>{context?.viewerId&&<>
    <div className="sd-admin-toolbar" aria-label="个人装饰偏好">
      <button type="button" aria-pressed={pref.mode !== 'CLASSIC'} onClick={()=>context.change({mode:'AUTO',...controls})}>跟随全站装扮</button>
      <button type="button" aria-pressed={pref.mode === 'CLASSIC'} onClick={()=>context.change({mode:'CLASSIC',...controls})}>恢复经典默认</button>
    </div>
    <section className="sd-user-controls"><h2>视觉与动效</h2>
      <label>头像框动效（本设备）
        <select value={effects} onChange={event => writeAvatarFrameEffectsPreference(event.target.value as AvatarFrameEffectsMode)}>
          <option value="full">完整</option>
          <option value="reduced">精简</option>
          <option value="off">关闭</option>
        </select>
      </label>
      <label>飘雪<input type="checkbox" checked={pref.snow} onChange={(event)=>change({snow:event.target.checked})} /></label>
      <label>灯串动画<input type="checkbox" checked={pref.lights} onChange={(event)=>change({lights:event.target.checked})} /></label>
      <label>导航栏装饰<input type="checkbox" checked={pref.nav} onChange={(event)=>change({nav:event.target.checked})} /></label>
      <label>特效强度<select value={pref.density} onChange={(event)=>change({density:event.target.value as DecorationControls['density']})}>
        {decorationDensities.map(value=><option value={value} key={value}>{({LIGHT:'轻量',STANDARD:'标准',RICH:'丰富'})[value]}</option>)}
      </select></label>
    </section>
    <p role="status">{context.status==='saving'?'正在保存…':context.message}</p>
  </>}</main>
}
