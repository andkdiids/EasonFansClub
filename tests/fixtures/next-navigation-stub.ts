/**
 * `next/navigation` 的浏览器测试替身。
 *
 * 个人主页的交互组件用 `useRouter/usePathname/useSearchParams` 读取与改写地址，
 * 在 esbuild 打包的独立页面里没有 Next App Router，直接渲染会抛
 * "invariant expected app router to be mounted"。这里提供与真实 API 同形的最小实现：
 * 路由跳转只改 location，search params 从当前地址解析。
 */
import { useMemo } from 'react'

export function useRouter() {
  return useMemo(() => ({
    push: (href: string) => { window.location.assign(href) },
    replace: (href: string) => { window.history.replaceState(null, '', href) },
    back: () => { window.history.back() },
    forward: () => { window.history.forward() },
    refresh: () => {},
    prefetch: () => {},
  }), [])
}

export function usePathname() {
  return typeof window === 'undefined' ? '/' : window.location.pathname
}

export function useSearchParams() {
  return useMemo(() => new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search), [])
}

export function useParams() {
  return {}
}

export function useSelectedLayoutSegment() {
  return null
}
