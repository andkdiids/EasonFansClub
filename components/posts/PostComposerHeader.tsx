import Link from 'next/link'
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'

export const composerPanel = 'post-composer mx-auto w-full min-w-0 max-w-[52rem] rounded-2xl bg-white text-slate-800 dark:bg-slate-950 dark:text-slate-100'
export const composerSection = 'min-w-0 px-4 py-5 sm:px-7'
export const composerControl = 'mt-2 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus-visible:border-sky-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/30 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100'
export const composerLabel = 'text-sm font-semibold text-slate-700 dark:text-slate-200'
export const composerSubmit = 'min-h-11 shrink-0 rounded-xl bg-brand-700 px-3.5 py-2 text-sm font-bold text-white transition hover:bg-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none'

export function PostComposerHeader({
  title, cancelHref, children, onCancel, hideTitle = false,
}: {
  title: string
  cancelHref: string
  children: ReactNode
  onCancel?: React.MouseEventHandler<HTMLAnchorElement>
  hideTitle?: boolean
}) {
  return (
    <header className="flex min-h-16 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-slate-100 px-4 py-3 sm:px-7 dark:border-slate-800">
      <div className="flex min-w-0 items-center gap-3 sm:gap-4">
        <Link href={cancelHref} onClick={onCancel} className="inline-flex min-h-11 shrink-0 items-center rounded-lg px-1 text-sm font-semibold text-slate-600 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-slate-300">
          取消
        </Link>
        <h1 className={hideTitle ? "sr-only" : "text-lg font-bold leading-tight text-slate-950 sm:text-xl dark:text-slate-50"}>{title}</h1>
      </div>
      {children}
    </header>
  )
}
export const composerTitle = 'w-full min-w-0 bg-transparent py-1 text-2xl font-bold tracking-tight text-slate-950 outline-none placeholder:font-semibold placeholder:text-slate-400 focus-visible:outline-none sm:text-3xl dark:text-white dark:placeholder:text-slate-500'
export const composerTool = 'inline-flex min-h-11 min-w-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-2.5 text-sm font-semibold text-slate-700 hover:bg-white hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-slate-200 dark:hover:bg-slate-800'

export function PostComposerSettings({ children }: { children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="min-w-0 border-t border-slate-100 pt-2 dark:border-slate-800">
      <h2 id={id} className="py-2 text-xs font-semibold text-slate-500 dark:text-slate-400">发布设置</h2>
      <div className="min-w-0 divide-y divide-slate-100 dark:divide-slate-800">{children}</div>
    </section>
  )
}

const settingIconPaths = {
  board: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  visibility: 'M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12zM14.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
  expiry: 'M7 3h10M7 21h10M8 3v4l4 5-4 5v4M16 3v4l-4 5 4 5v4',
  schedule: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM7 3v4M17 3v4M3 10h18M12 13v3l2 1',
}

const inlineSettingsMedia = '(min-width: 768px)'
function watchSettingsLayout(onChange: () => void) {
  const media = window.matchMedia(inlineSettingsMedia)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}
const useInlineSettings = () => useSyncExternalStore(
  watchSettingsLayout, () => window.matchMedia(inlineSettingsMedia).matches, () => false,
)

export function PostComposerSetting({ title, value, icon, children, forceOpen = false }: {
  title: string
  value: string
  icon: keyof typeof settingIconPaths
  children: ReactNode
  forceOpen?: boolean
}) {
  const sheet = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  const inline = useInlineSettings()
  const [expanded, setExpanded] = useState(false)
  const show = () => {
    const dialog = sheet.current
    if (!dialog || dialog.open) return
    if (window.matchMedia(inlineSettingsMedia).matches) dialog.show()
    else dialog.showModal()
    setExpanded(true)
  }
  const toggle = () => {
    if (sheet.current?.open) sheet.current.close()
    else show()
  }
  useEffect(() => {
    const dialog = sheet.current
    if (!dialog || (!forceOpen && !dialog.open)) return
    const reopen = dialog.open && dialog.matches(':modal') === inline
    if (reopen) dialog.close()
    if (!dialog.open) {
      if (inline) dialog.show()
      else dialog.showModal()
      setExpanded(true)
    }
  }, [forceOpen, inline])
  return (
    <div className="min-w-0">
      <button ref={trigger} type="button" id={id + "-trigger"} aria-haspopup={inline ? undefined : "dialog"} aria-expanded={expanded} aria-controls={id} onClick={toggle}
        className="flex min-h-12 w-full min-w-0 items-center gap-3 rounded-lg py-2.5 text-left text-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:hover:bg-slate-900">
        <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-slate-500 dark:text-slate-400"><path d={settingIconPaths[icon]} /></svg>
        <span className="shrink-0 font-semibold text-slate-900 dark:text-slate-100">{title}</span>
        <span className="ml-auto min-w-0 truncate text-right text-slate-500 dark:text-slate-400" title={value}>{value}</span>
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" className="shrink-0 text-slate-400"><path d={inline ? (expanded ? "m6 15 6-6 6 6" : "m6 9 6 6 6-6") : "m9 6 6 6-6 6"} /></svg>
      </button>
      <dialog id={id} ref={sheet} aria-labelledby={inline ? id + '-trigger' : id + '-title'} className="post-composer-setting-sheet"
        onInvalidCapture={show}
        onClose={() => {
          if (sheet.current?.open) return
          setExpanded(false)
          trigger.current?.focus({ preventScroll: true })
        }}
        onKeyDown={(event) => {
          if (inline && event.key === 'Escape') {
            event.stopPropagation()
            sheet.current?.close()
          }
        }}
        onClick={(event) => {
          if (inline || event.target !== event.currentTarget) return
          const box = event.currentTarget.getBoundingClientRect()
          if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) event.currentTarget.close()
        }}>
        <div className="post-composer-setting-sheet-heading mb-4 flex items-center justify-between gap-4 border-b border-slate-100 pb-3 dark:border-slate-800">
          <h3 id={id + '-title'} className="text-base font-bold">{title}</h3>
          <button type="button" onClick={() => sheet.current?.close()} className="min-h-11 rounded-lg px-3 text-sm font-semibold text-brand-700 hover:bg-sky-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:text-sky-400 dark:hover:bg-slate-800">完成</button>
        </div>
        {children}
      </dialog>
    </div>
  )
}