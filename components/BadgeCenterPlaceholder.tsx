export function BadgeCenterPlaceholder() {
  return <div role="status" aria-label="正在读取展览内容" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-badge-preview="empty">
    {[0, 1, 2].map((index) => <div key={index} aria-hidden="true" className="flex items-center gap-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
      <span className="size-12 shrink-0 rounded-full bg-slate-100 motion-safe:animate-pulse dark:bg-slate-800" />
      <span className="grid flex-1 gap-2"><span className="h-3 w-2/3 rounded bg-slate-100 dark:bg-slate-800" /><span className="h-2 w-1/2 rounded bg-slate-100 dark:bg-slate-800" /></span>
    </div>)}
  </div>
}
