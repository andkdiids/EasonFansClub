/**
 * 旧版 iOS WebKit（Safari / 微信 WKWebView，iOS < 15.4）没有实现
 * HTMLDialogElement：<dialog> 被当作未知元素，showModal()/close() 都不存在。
 *
 * 顺大师的顺取结果弹窗在 useEffect 里无条件调用 showModal()。该调用只在
 * setResult(round)（即服务端确认顺取成功）之后才第一次执行，因此旧 iOS 上
 * 表现为「顺取成功 → TypeError 从 effect 冒泡 → app/error.tsx 全局兜底」。
 *
 * 这里集中做特性检测与安全降级：
 * - 支持原生 dialog：行为与原来完全一致；
 * - 不支持：写入 open 属性 + data-dialog-fallback，由 CSS 渲染成 fixed 覆盖层；
 * - 任何异常都被吞在该工具内部，绝不让它冒泡到 React 错误边界。
 */

export type DialogLike = HTMLElement & {
  open?: boolean
  showModal?: () => void
  close?: () => void
}

/** 仅在真正存在 showModal 方法时返回 true。 */
export function supportsNativeDialog(element: DialogLike | null | undefined): boolean {
  return typeof element?.showModal === 'function'
}

function applyFallback(element: DialogLike): void {
  try {
    if (!element.hasAttribute('open')) element.setAttribute('open', '')
    element.setAttribute('data-dialog-fallback', 'true')
  } catch {
    /* 元素已被卸载：降级失败也不能抛出异常 */
  }
}

/**
 * 打开弹窗。返回是否使用了原生 showModal（false 表示走了降级路径）。
 */
export function openDialogSafely(element: DialogLike | null | undefined): boolean {
  if (!element) return false
  if (supportsNativeDialog(element)) {
    try {
      if (!element.open) element.showModal!()
      return true
    } catch {
      applyFallback(element)
      return false
    }
  }
  applyFallback(element)
  return false
}

/** 关闭弹窗。对不支持原生 dialog 的浏览器移除降级标记。 */
export function closeDialogSafely(element: DialogLike | null | undefined): void {
  if (!element) return
  try {
    if (typeof element.close === 'function' && element.open) {
      element.close()
      return
    }
  } catch {
    /* 落到下面的属性清理 */
  }
  try {
    element.removeAttribute('open')
    element.removeAttribute('data-dialog-fallback')
  } catch {
    /* 元素已被卸载 */
  }
}

/** 弹窗当前是否可见（原生 open 或降级 open 属性）。 */
export function isDialogOpen(element: DialogLike | null | undefined): boolean {
  if (!element) return false
  return Boolean(element.open) || element.hasAttribute('open')
}
