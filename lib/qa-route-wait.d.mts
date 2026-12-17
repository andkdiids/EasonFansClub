export const routeWaitStages: Readonly<Record<'notifications' | 'forum', readonly string[]>>
export function startQaRouteWait(request: Request, route: 'notifications' | 'forum'): {
  mark(label: string): void
  finish(): void
} | undefined
