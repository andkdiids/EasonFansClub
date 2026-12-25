'use client'
import { DecorationSlot } from '@/components/decorations/DecorationSlot'
import { navigateToWebAccountSettings } from '@/lib/web-account-settings-navigation'

import { clearNavigationCache } from '@/lib/clear-navigation-cache'
import { openWebAccountLogoutSelection } from '@/lib/web-account-logout'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { BrandMark } from '@/components/BrandMark'
import { ThemeToggle } from '@/components/ThemeToggle'
import { UiIcon } from '@/components/UiIcon'
import { EcenterEditButton, EcenterShortcutEditorPanel } from './EcenterShortcutEditor'
import { UserProfileSummary, type AppShellGrowth } from '@/components/UserProfileSummary'
import type { SessionShellUser } from '@/lib/auth'
import type { EcenterFeatureItem } from '@/lib/ecenter-features'
import { isAppNavigationActive, type AppNavigationItem } from './navigation'

type NavLeafItem = Pick<AppNavigationItem, 'href' | 'label' | 'icon' | 'activePrefixes' | 'showsUnread'> & { featureKey: string }
type NavLeafProps = { item: NavLeafItem; pathname: string; unreadCount: number | null; suppressActive?: boolean }

function NavLeaf({ item, pathname, unreadCount, suppressActive }: Readonly<NavLeafProps>) {
  const active = !suppressActive && isAppNavigationActive(pathname, item)
  return <Link href={item.href} aria-current={active ? 'page' : undefined}>
    <UiIcon name={item.icon} />
    <span>{item.label}</span>
    {item.showsUnread && unreadCount !== null && unreadCount > 0 ? <b>{unreadCount}</b> : null}
  </Link>
}

export function Sidebar({ user, growth, logoUrl, unreadCount, canAccessAdmin, ecenterFeatures, webAccountSettingsEnabled = false }: Readonly<{ user: SessionShellUser; growth: AppShellGrowth; logoUrl: string | null; unreadCount: number | null; canAccessAdmin: boolean; ecenterFeatures: readonly EcenterFeatureItem[]; webAccountSettingsEnabled?: boolean }>) {
  const pathname = usePathname()
  const [menuOpen, setMenuOpen] = useState(false)
  const [ecenterEditing, setEcenterEditing] = useState(false)
  const [userFeatures, setUserFeatures] = useState<readonly EcenterFeatureItem[]>(ecenterFeatures)
  const menuRootRef = useRef<HTMLDivElement>(null)

  useEffect(() => setMenuOpen(false), [pathname])
  useEffect(() => setUserFeatures(ecenterFeatures), [ecenterFeatures])

  useEffect(() => {
    if (!menuOpen) return
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!menuRootRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [menuOpen])

  async function logout() {
    if (openWebAccountLogoutSelection()) return
    if ((await fetch('/api/auth/logout', { method: 'POST' })).ok) {
      await clearNavigationCache()
      if ('BroadcastChannel' in window) {
        const channel = new BroadcastChannel(`eason-private-sync:${user.id}`)
        channel.postMessage({ type: 'logout', userId: user.id })
        channel.close()
      }
      location.replace('/login')
    }
  }

  function navigation(items: readonly NavLeafItem[], label: string) {
    const packet = items.find((item) => item.featureKey === 'PASSWORD_PACKET')
    const packetActive = packet !== undefined && isAppNavigationActive(pathname, packet)
    return <nav className="sidebar-nav" aria-label={label}>{items.map((item) => (
      <NavLeaf key={item.featureKey} item={item} pathname={pathname} unreadCount={unreadCount} suppressActive={packetActive && item.featureKey === 'MATERIAL_REDEMPTIONS'} />
    ))}</nav>
  }

  const resolvedFeatures = userFeatures.length > 0 ? userFeatures : ecenterFeatures
  const visibleFeatures = resolvedFeatures.filter((item) => (
    !item.hidden
    && item.isEnabled
    && (!item.requiresAdmin || canAccessAdmin)
  ))
  const primaryNavigation = visibleFeatures.filter((item) => (
    item.showInDesktopSidebar && item.sidebarSection === 'primary'
  ))
  const quickNavigation = visibleFeatures.filter((item) => (
    item.showInDesktopSidebar && item.sidebarSection === 'quick' && item.showInQuickNavigation
  ))

  return <>
    <aside className="app-sidebar">
      <Link href="/community" className="sidebar-brand sd-anchor" aria-label="社区首页"><BrandMark logoUrl={logoUrl} compact /><DecorationSlot name="desktop-logo" /></Link><DecorationSlot name="desktop-sidebar" />
      <div className="app-sidebar-scroll" data-ecenter-editing={ecenterEditing ? 'true' : undefined}>
        {navigation(primaryNavigation, '主要导航')}
        {!ecenterEditing ? <div className="sidebar-section-heading sd-anchor"><DecorationSlot name="desktop-quick-links" />
          <p className="sidebar-section-label">快捷入口</p>
          <EcenterEditButton onClick={() => setEcenterEditing(true)}>编辑</EcenterEditButton>
        </div> : null}
        {!ecenterEditing ? navigation(quickNavigation, '快捷入口') : null}
      </div>
      <div ref={menuRootRef} className="sidebar-user">
      {menuOpen ? <div className="sidebar-user-menu" role="menu">
        <Link href="/profile" role="menuitem">个人病历</Link>
        <Link href="/notifications" role="menuitem">消息中心</Link>
        <Link href="/settings/security" role="menuitem">账号安全</Link>
        <Link href="/settings/privacy" role="menuitem">隐私设置</Link>
        {canAccessAdmin ? <Link href="/admin" role="menuitem" className="sidebar-user-admin">后台管理</Link> : null}
        {webAccountSettingsEnabled ? <a href="/settings/accounts" role="menuitem" onClick={(event) => { if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return; event.preventDefault(); void navigateToWebAccountSettings(user.id, () => window.location.assign('/settings/accounts')) }}>切换账号</a> : null}
        <button type="button" role="menuitem" onClick={logout}>退出登录</button>
      </div> : null}
      <UserProfileSummary user={user} growth={growth} onActivate={() => setMenuOpen((value) => !value)} />
      <div className="sidebar-actions" aria-label="用户快捷操作">
        <Link href="/notifications" aria-label={unreadCount === null ? '消息通知，未读数暂不可用' : `消息通知，${unreadCount}条未读`} className="sidebar-notification-action">
          <UiIcon name="bell" />
          {unreadCount !== null && unreadCount > 0 ? <b>{unreadCount}</b> : null}
        </Link>
        <ThemeToggle />
        {webAccountSettingsEnabled ? <a href="/settings/accounts" aria-label="切换账号" title="切换账号" onClick={(event) => { if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return; event.preventDefault(); void navigateToWebAccountSettings(user.id, () => window.location.assign('/settings/accounts')) }}><UiIcon name="replace" /></a> : null}
        <button type="button" onClick={logout} aria-label="退出登录"><UiIcon name="logout" /></button>
      </div>
      </div>
    </aside>
    {ecenterEditing ? <>
      <button type="button" className="ecenter-editor-backdrop" onClick={() => setEcenterEditing(false)} aria-label="关闭编辑 E院中心" />
      <EcenterShortcutEditorPanel
        initialFeatures={userFeatures}
        variant="sidebar"
        onSaved={(features) => setUserFeatures(features)}
        onDone={() => setEcenterEditing(false)}
      />
    </> : null}
  </>
}
