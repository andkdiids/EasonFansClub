export type QuickRelation = 'NONE' | 'FOLLOWING' | 'FOLLOW_BACK' | 'MUTUAL'
export type QuickRelationshipChange = { viewerId: string; targetId: string; relation: QuickRelation; followDelta?: -1 | 0 | 1 }

const eventName = 'ecfc:connection-changed'
const inFlight = new Set<string>()

export function hasQuickFollow(relation: QuickRelation) {
  return relation === 'MUTUAL' || relation === 'FOLLOWING'
}

export function predictQuickRelation(relation: QuickRelation, follow: boolean): QuickRelation {
  const reverse = relation === 'MUTUAL' || relation === 'FOLLOW_BACK'
  return follow ? reverse ? 'MUTUAL' : 'FOLLOWING' : reverse ? 'FOLLOW_BACK' : 'NONE'
}

export function observeQuickRelationshipChanges(listener: (event: QuickRelationshipChange) => void) {
  function receive(event: Event) {
    const detail = (event as CustomEvent<QuickRelationshipChange>).detail
    if (detail && typeof detail.viewerId === 'string' && typeof detail.targetId === 'string' &&
      ['NONE', 'FOLLOWING', 'FOLLOW_BACK', 'MUTUAL'].includes(detail.relation)) listener(detail)
  }
  window.addEventListener(eventName, receive)
  return () => window.removeEventListener(eventName, receive)
}

export function observeQuickRelationship(
  viewerId: string | undefined,
  targetId: string,
  listener: (relation: QuickRelation) => void,
) {
  if (!viewerId) return () => {}
  return observeQuickRelationshipChanges((detail) => {
    if (detail.viewerId === viewerId && detail.targetId === targetId) listener(detail.relation)
  })
}

export async function requestQuickRelationship(
  viewerId: string | undefined,
  targetId: string,
  follow: boolean,
  current: QuickRelation,
): Promise<QuickRelation | null> {
  const key = JSON.stringify([viewerId ?? null, targetId])
  if (inFlight.has(key)) return null
  inFlight.add(key)
  try {
    const response = await fetch('/api/friends/' + encodeURIComponent(targetId) + '/follow', {
      method: follow ? 'POST' : 'DELETE',
      credentials: 'same-origin',
      cache: 'no-store',
    })
    const data = await response.json().catch(() => null)
    if (!response.ok || data?.ok !== true || data.followed !== follow) {
      throw new Error(typeof data?.message === 'string' ? data.message : '操作未确认，请稍后重试。')
    }
    const relation = follow
      ? data.relation === 'MUTUAL' ? 'MUTUAL' : 'FOLLOWING'
      : data.relation === 'FOLLOW_BACK' || data.relation === 'NONE'
        ? data.relation as QuickRelation : predictQuickRelation(current, false)
    if (viewerId) {
      window.dispatchEvent(new CustomEvent<QuickRelationshipChange>(eventName, { detail: { viewerId, targetId, relation, followDelta: data.followDelta === 1 || data.followDelta === -1 ? data.followDelta : 0 } }))
    }
    window.dispatchEvent(new Event('friend-dock:refresh'))
    window.dispatchEvent(new Event('unread-summary:refresh'))
    return relation
  } finally {
    inFlight.delete(key)
  }
}
