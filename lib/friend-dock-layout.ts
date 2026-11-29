/**
 * 活跃症面板的共享高度计算与 CSS 能力检测。
 *
 * 旧版 iOS WebKit 不支持 dvh / min() / color-mix() 时会丢弃整条声明。
 * CSS 侧保留传统 vh 回退；这里再按 visualViewport 给出像素级兜底，
 * 保证父容器永远有确定高度，主体 flex:1 + min-height:0 才能正常滚动。
 */

export type FriendDockCssSupport = {
  dvh: boolean
  svh: boolean
  min: boolean
  colorMix: boolean
  visualViewport: boolean
}

function supports(
  css: { supports?: (property: string, value: string) => boolean } | undefined,
  property: string,
  value: string,
): boolean {
  try {
    return typeof css?.supports === 'function' && css.supports(property, value)
  } catch {
    return false
  }
}

export function detectFriendDockCssSupport(): FriendDockCssSupport {
  if (typeof window === 'undefined') {
    return { dvh: false, svh: false, min: false, colorMix: false, visualViewport: false }
  }
  const css = typeof CSS !== 'undefined' ? CSS : undefined
  return {
    dvh: supports(css, 'height', '100dvh'),
    svh: supports(css, 'height', '100svh'),
    min: supports(css, 'height', 'min(82vh, 100vh)'),
    colorMix: supports(css, 'color', 'color-mix(in srgb, red, blue)'),
    visualViewport: typeof window.visualViewport !== 'undefined',
  }
}

/**
 * 与 CSS 的 82vh / (viewport - 120px) 口径一致，供旧 WebKit 直接写像素高度。
 * viewport 无效时返回 0，不写内联样式，让 CSS 传统回退生效。
 */
export function getFriendDockPanelHeight(viewportHeight: number): number {
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return 0
  const target = viewportHeight * 0.82
  const cap = Math.max(200, viewportHeight - 120)
  return Math.round(Math.min(target, cap))
}
