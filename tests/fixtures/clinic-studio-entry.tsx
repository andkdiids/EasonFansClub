import Link from 'next/link'
import { createRoot } from 'react-dom/client'
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { ClinicHomeClient } from '@/components/clinic/ClinicHomeClient'
import { ClinicDetailClient } from '@/components/clinic/ClinicDetailClient'
import { ClinicComposer } from '@/components/clinic/ClinicComposer'
import { ClinicPersonalCenter } from '@/components/clinic/ClinicPersonalCenter'
import type { ComponentProps } from 'react'

type Fixture = {
  home: ComponentProps<typeof ClinicHomeClient>
  detail: ComponentProps<typeof ClinicDetailClient>
  personal: ComponentProps<typeof ClinicPersonalCenter>
}

export function mount(target: HTMLElement, screen: keyof Fixture | 'new', props: Fixture) {
  const router = {
    back: () => history.back(), forward: () => history.forward(), refresh: () => {},
    push: (href: string) => history.pushState(null, '', href),
    replace: (href: string) => history.replaceState(null, '', href),
    prefetch: () => {},
  }
  createRoot(target).render(<AppRouterContext.Provider value={router}><div className="clinic-studio">{
    screen === 'home' ? <ClinicHomeClient {...props.home} /> :
      screen === 'detail' ? <ClinicDetailClient {...props.detail} /> :
        screen === 'new' ? <ClinicComposer isAuthenticated /> :
          <main className="clinic-page-shell clinic-me-page"><ClinicPersonalCenter {...props.personal} /></main>
  }{
    screen === 'detail' && props.detail.isAuthenticated ? <><div className="friend-dock" aria-label="合成活跃症入口"><div className="friend-dock-actions"><button className="friend-dock-toggle">活跃症</button><button className="friend-dock-collapse" type="button">›</button></div></div><nav className="mobile-bottom-nav app-mobile-nav" data-mobile-main-nav="true" aria-label="合成手机导航"><Link href="/clinic">门诊部</Link></nav></> : null
  }</div></AppRouterContext.Provider>)
}
