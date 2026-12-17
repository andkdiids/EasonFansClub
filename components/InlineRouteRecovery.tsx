export type RouteRecoveryProps = {
  error: Error & { digest?: string }
  reset: () => void
}

export function InlineRouteRecovery({ retry, message = '暂时无法加载，点击重试。', standalone = false }: {
  retry: () => void
  message?: string
  standalone?: boolean
}) {
  return (
    <section
      role="alert"
      style={standalone ? { margin: '2rem auto', maxWidth: '32rem', padding: '1rem', textAlign: 'center' } : undefined}
      className="mx-auto my-4 flex max-w-lg flex-wrap items-center justify-center gap-3 px-4 py-3 text-sm"
    >
      <p>{message}</p>
      <button type="button" onClick={retry} className="min-h-11 px-3 font-semibold underline underline-offset-4">
        重试
      </button>
    </section>
  )
}
