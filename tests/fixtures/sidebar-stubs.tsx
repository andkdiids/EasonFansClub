import type { ReactNode } from 'react'

/** 浏览器验收用的最小替身：只替换视觉/路由细节，保留 Sidebar 的真实筛选与排序逻辑。 */
export function usePathname() {
  return (globalThis as unknown as { __pathname?: string }).__pathname || '/shun-master'
}

export function BrandMark() { return <span data-fixture="brand" /> }
export function ThemeToggle() { return <button type="button">主题</button> }
export function UiIcon({ name }: { name: string }) { return <span data-icon={name} /> }
export function EcenterEditButton({ onClick }: { onClick: () => void }) {
  return <button type="button" onClick={onClick}>编辑</button>
}
export function EcenterShortcutEditorPanel() { return <div data-fixture="editor" /> }
export function UserProfileSummary() { return <div data-fixture="user" /> }
export function Link({ href, children, ...rest }: { href: string; children: ReactNode } & Record<string, unknown>) {
  return <a href={href} {...rest}>{children}</a>
}
