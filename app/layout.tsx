import { PostReturnBoundary } from '@/components/PostReturnBoundary'
import { ShunDropToast } from '@/components/shun-master/ShunDropToast'
import { shunItemsFeatureEnabled } from '@/lib/shun-item-config'
import type { Metadata, Viewport } from 'next'
import { AppShell } from '@/components/layout/AppShell'
import { AuthSessionRestore } from '@/components/AuthSessionRestore'
import { DisableNativeImageDrag } from '@/components/DisableNativeImageDrag'
import { NotificationProvider } from '@/components/NotificationProvider'
import { MaterialReminderPopup } from '@/components/MaterialReminderPopup'
import { NotificationToast } from '@/components/NotificationToast'
import { PerformanceAudit } from '@/components/PerformanceAudit'
import { MusicPlayerProvider } from '@/components/music/MusicPlayerProvider'
import { CdMusicRoot } from '@/components/CdMusicRoot'
import { cookies } from 'next/headers'
import { authCookieName } from '@/lib/auth-cookie'
import { getWebAccountRequestActor, getWebAccountRecoveryView, getLegacyAccountRequestActor } from '@/lib/web-account-ingress'
import { legacyAccountDocumentBootstrap, webAccountDocumentBootstrap } from '@/lib/web-account-document-bootstrap'
import { legacyAccountViewFromTokenClaims } from '@/lib/web-account-legacy-view'
import { isWebAccountRuntimeEnabled, isWebAccountSessionSupported } from '@/lib/web-account-runtime'
import { getWebAccountAdminConfig } from '@/lib/web-account-admin-config'
import { WebAccountMediaProvider } from '@/components/WebAccountMedia'
import { getPublicOrigin } from '@/lib/url-safety'
import { WebAccountDocumentBoundary } from '@/components/WebAccountDocumentBoundary'
import { createHash } from 'node:crypto'
import { VirtualKeyboardManager } from '@/components/VirtualKeyboardManager'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { getCurrentUser, getSessionUserFromCookie, isAuthServiceUnavailableError } from '@/lib/auth'
import { calculateGrowthSummary, defaultGrowthLevels, getGrowthSummary } from '@/lib/growth'
import { publicImageUrl } from '@/lib/images'
import { getUnreadSummary, type UnreadSummary } from '@/lib/notifications'
import { logNotificationError } from '@/lib/notification-errors'
import { getSiteAppearance } from '@/lib/site-config'
import { getEcenterFeaturesForUser } from '@/lib/ecenter-features'
import { buildPageMetadata, SITE_DESCRIPTION, SITE_TITLE } from '@/lib/share-metadata'
import { WECHAT_SHARE_IMAGE_PATH } from '@/lib/wechat-share-image'
import './globals.css'
import './friend-swipe-pager.css'
import './image-editor.css'
import './site-decoration.css'
import './christmas-v4.css'
import { DecorationProvider } from '@/components/decorations/DecorationProvider'
import { OverlayScrollBoundaries } from '@/components/layout/OverlayScrollBoundaries'
import { DecorationSnow } from '@/components/decorations/DecorationSnow'
import { readSiteDecorationControls, readSitewideDecoration } from '@/lib/site-decoration-server'
import './entertainment-theme.css'

// The root shell reads the request session and runtime site configuration.
// Keep its metadata and authenticated shell out of build-time prerendering.
export const dynamic = 'force-dynamic'

// 移动端标准响应式 viewport（Next.js 官方 metadata 单一来源，勿再手动插入
// 第二个 <meta name="viewport">）：
// - width=device-width + initialScale=1：页面严格按设备宽度渲染（不出现桌面
//   980px 布局），375/390/412px 各按其自身 viewport 布局；
// - maximumScale=1 + userScalable=false：禁用双指把整页缩小成“桌面小页面”；
// - interactiveWidget='resizes-content'：Android Chrome/微信 XWeb 等动态地址栏
//   变化时布局视口跟随可视区重排，保证 fixed 底部导航首帧即在可视区底、
//   不会被地址栏/工具栏推出屏幕（旧内核忽略该字段，无副作用）。
// 桌面浏览器不执行 viewport 缩放指令，桌面端零影响。
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  interactiveWidget: 'resizes-content',
  themeColor: '#0f5f8f',
  colorScheme: 'light dark',
}

export function generateMetadata(): Metadata {
  return {
    ...buildPageMetadata({
      title: SITE_TITLE,
      description: SITE_DESCRIPTION,
      canonical: '/',
      imageUrl: WECHAT_SHARE_IMAGE_PATH,
    }),
    manifest: '/manifest.webmanifest',
    appleWebApp: {
      capable: true,
      title: '私家E院',
      statusBarStyle: 'default',
    },
  }
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const themeInit = `(function(){try{var t=localStorage.getItem('ecfc-theme');if(t!=='day'&&t!=='midnight')t=window.matchMedia('(prefers-color-scheme: dark)').matches?'midnight':'day';document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t==='midnight'?'dark':'light'}catch(e){}})()`
  const recovery = getWebAccountRecoveryView()
  if (recovery) return (
    <html lang="zh-CN" suppressHydrationWarning data-ecfc-account-view="1">
      <head><script dangerouslySetInnerHTML={{ __html: webAccountDocumentBootstrap({ containerId: recovery.containerId, generation: String(recovery.generation) }) }} /><script dangerouslySetInnerHTML={{ __html: themeInit }} /></head>
      <body>{children}</body>
    </html>
  )
  const cookieUser = await getSessionUserFromCookie()
  const sessionUser = cookieUser ? await getCurrentUser().catch((error) => {
    if (!isAuthServiceUnavailableError(error)) throw error
    // Keep the JWT-backed shell during a temporary user lookup outage. This is
    // deliberate degraded UI, never an anonymous/null fallback that can cause
    // a later click to redirect a valid session to /login.
    logNotificationError('layout.auth-degraded', { userId: cookieUser.id }, error)
    return cookieUser
  }) : null
  const fallbackGrowth = calculateGrowthSummary(sessionUser?.experience || 0, [...defaultGrowthLevels])
  const emptyUnreadSummary = { notifications: 0, system: 0, replies: 0, likes: 0, wall: 0, feedbackReplies: 0, feedback: 0, friendRequests: 0, directMessages: 0, messages: 0, review: 0, total: 0 }
  const [decoration, decorationControls, [appearance, adminPermission, growth]] = await Promise.all([
    readSitewideDecoration().catch(() => null),
    sessionUser ? readSiteDecorationControls(sessionUser.id).catch(() => undefined) : undefined,
    sessionUser ? Promise.all([
      getSiteAppearance().catch(() => null),
      hasAdminPermission(sessionUser).catch((error) => {
        logNotificationError('layout.notification-permission', { userId: sessionUser.id }, error)
        return null
      }),
      getGrowthSummary(sessionUser.experience || 0).catch(() => fallbackGrowth),
    ]) : [null, false, fallbackGrowth] as const,
  ])
  const canAccessAdmin = adminPermission === true
  const unreadSummary: UnreadSummary | null = sessionUser
    ? adminPermission === null ? null : await getUnreadSummary(sessionUser.id, canAccessAdmin).catch((error) => {
        logNotificationError('layout.unread-summary', { userId: sessionUser.id }, error)
        // Do not turn an unavailable core query into a false "0 unread" badge.
        // The client provider keeps the summary unavailable until a later
        // authoritative refresh succeeds.
        return null
      })
    : emptyUnreadSummary
  const ecenterFeatures = sessionUser ? await getEcenterFeaturesForUser(Boolean(canAccessAdmin), sessionUser.id) : []
  const logoUrl = publicImageUrl(appearance?.images.navLogoUrl || appearance?.images.logoUrl)
  const accountActor = getWebAccountRequestActor()
  const documentView = accountActor && accountActor.userId === sessionUser?.id ? { containerId: accountActor.containerId, generation: String(accountActor.generation) } : null
  const webAccountSettingsEnabled = Boolean(sessionUser && isWebAccountSessionSupported() && (documentView || (!accountActor && isWebAccountRuntimeEnabled() && (await getWebAccountAdminConfig().catch(()=>null))?.config.enabled === true)))
  const legacyView = !documentView && isWebAccountSessionSupported() && sessionUser && cookieUser?.id === sessionUser.id
    ? getLegacyAccountRequestActor()?.view ?? legacyAccountViewFromTokenClaims(cookieUser) : null
  const cdEnabled=process.env.ANGEL_GIFT_CD_MUSIC_ENABLED==='1'&&Boolean(sessionUser)
  const cdScope=cdEnabled?createHash('sha256').update(documentView ? 'web-account:'+documentView.containerId+':'+documentView.generation : (await cookies()).getAll(authCookieName).map(c=>c.value).join('\n')).digest('hex'):''
  const shellUser = sessionUser ? {
    id: sessionUser.id,
    uid: sessionUser.uid,
    nickname: sessionUser.nickname,
    avatarUrl: sessionUser.avatarUrl,
    equippedBadges: sessionUser.equippedBadges,
    equippedBadge: sessionUser.equippedBadge,
  } : null
  const application = <>
        <DisableNativeImageDrag />
        <PerformanceAudit />
        <AuthSessionRestore initialUserId={sessionUser?.id || null} />
        <VirtualKeyboardManager />
        <OverlayScrollBoundaries />
        <PostReturnBoundary viewerScope={sessionUser ? 'viewer:' + sessionUser.id : 'guest'} />
        <NotificationProvider userId={sessionUser?.id || null} initialSummary={unreadSummary}>
          <DecorationProvider key={sessionUser?.id ?? "guest"} viewerId={sessionUser?.id ?? null} initial={decoration} personalPreference={decorationControls} sitewide>
          <DecorationSnow />
          {cdEnabled&&sessionUser?<CdMusicRoot key={sessionUser.id+':'+cdScope} viewerId={sessionUser.id} scope={cdScope}>
            <AppShell user={shellUser} growth={growth} logoUrl={logoUrl} canAccessAdmin={canAccessAdmin} ecenterFeatures={ecenterFeatures} webAccountSettingsEnabled={webAccountSettingsEnabled}>{children}</AppShell>
          </CdMusicRoot>:<MusicPlayerProvider>
            <AppShell user={shellUser} growth={growth} logoUrl={logoUrl} canAccessAdmin={canAccessAdmin} ecenterFeatures={ecenterFeatures} webAccountSettingsEnabled={webAccountSettingsEnabled}>
              {children}
            </AppShell>
          </MusicPlayerProvider>}
          </DecorationProvider>
        </NotificationProvider>
        <NotificationToast enabled={Boolean(sessionUser)} />
        {sessionUser && process.env.MATERIAL_REDEMPTION_POPUP_ENABLED==='1' && <MaterialReminderPopup key={sessionUser.id} />}
        {sessionUser && shunItemsFeatureEnabled() && <ShunDropToast key={sessionUser.id} userId={sessionUser.id} />}
  </>
  return (
    <html lang="zh-CN" suppressHydrationWarning data-ecfc-account-view={documentView ? "1" : undefined} data-ecfc-account-scope={documentView ? documentView.containerId + ":" + documentView.generation : undefined} data-ecfc-legacy-owner={legacyView?.ownerId} data-ecfc-legacy-version={legacyView?.sessionVersion}>
      <head>
        {documentView && <script dangerouslySetInnerHTML={{ __html: webAccountDocumentBootstrap(documentView) }} />}
        {legacyView && <script dangerouslySetInnerHTML={{ __html: legacyAccountDocumentBootstrap(legacyView) }} />}
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
      </head>
      <body>
        {sessionUser && isWebAccountSessionSupported() ? (
          <WebAccountDocumentBoundary ownerId={sessionUser.id} view={documentView} legacyVersion={legacyView?.sessionVersion}><WebAccountMediaProvider origin={getPublicOrigin()} documentView={{view:documentView,legacyView}}>{application}</WebAccountMediaProvider></WebAccountDocumentBoundary>
        ) : application}
      </body>
    </html>
  )
}
