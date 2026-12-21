import { parseCdPreview, type CdPreview } from './angel-gift-cd-preview'

type SourceKind = 'cd' | 'easmusic'
type AccountScope = Readonly<{ viewerId: string; containerId: string | null; generation: string | null }>
type Stage = Readonly<{ kind: SourceKind; epoch: number; signal: AbortSignal }>
type ReadyCd = Readonly<{ stage: Stage; preview: CdPreview }>
type Lease = Readonly<{ kind: 'cd'; preview: CdPreview; epoch: number } | { kind: 'easmusic'; epoch: number }>

function sameScope(a: AccountScope | null, b: AccountScope | null) {
  return a === b || Boolean(a && b && a.viewerId === b.viewerId && a.containerId === b.containerId
    && a.generation === b.generation)
}

function validScope(scope: AccountScope | null): scope is AccountScope {
  return Boolean(scope?.viewerId && ((scope.containerId === null && scope.generation === null)
    || (scope.containerId && scope.generation)))
}

// One instance per root music provider. Staging does not change the owner.
// The provider must synchronously apply an accepted lease or identity reset to
// its one audio element, and check isCurrent before every async side effect.
export function createMusicSourceOwnership() {
  let scope: AccountScope | null = null
  let epoch = 0
  let pending: { stage: Stage; controller: AbortController; replayOf: Lease | null; ready: ReadyCd | null } | null = null
  let owner: Lease | null = null

  function replaceScope(nextScope: AccountScope | null) {
    const previous = owner
    const stale = pending
    epoch += 1
    scope = validScope(nextScope) ? Object.freeze({ ...nextScope }) : null
    owner = null
    pending = null
    stale?.controller.abort()
    return previous
  }

  function begin(kind: SourceKind, replayOf: Lease | null = null) {
    if (!scope) return null
    const stale = pending
    const controller = new AbortController()
    const stage = Object.freeze({ kind, epoch, signal: controller.signal })
    pending = { stage, controller, replayOf, ready: null }
    stale?.controller.abort()
    return stage
  }

  function isPending(stage: Stage) {
    return pending?.stage === stage && epoch === stage.epoch && !stage.signal.aborted
  }

  function commit(stage: Stage, next: Lease) {
    if (!isPending(stage) || next.kind !== stage.kind) return null
    const previous = owner
    pending = null
    owner = Object.freeze(next)
    return { current: owner, previous }
  }

  function cancel(stage: Stage) {
    if (!isPending(stage)) return false
    const cancelled = pending
    pending = null
    cancelled?.controller.abort()
    return true
  }

  return {
    active: () => owner,
    isCurrent: (lease: Lease) => owner === lease && epoch === lease.epoch,
    canResumeCd: (lease: Lease, nowMs: number) => owner === lease && epoch === lease.epoch
      && lease.kind === 'cd' && Number.isSafeInteger(nowMs) && nowMs >= 0 && nowMs < lease.preview.expiresAtMs,
    syncIdentity(nextScope: AccountScope | null) {
      return sameScope(scope, nextScope) ? null : replaceScope(nextScope)
    },
    // An invalidation notice is not an identity. Fail closed until the
    // authoritative server view is seen, even if the viewer ID stays equal.
    invalidateIdentity: () => replaceScope(null),
    begin: (kind: SourceKind) => begin(kind),
    // Replay is a new authorization, never reuse an old URL from cache. A
    // changed revision is a new explicit selection, not replay of this disc.
    beginReplay(lease: Lease) {
      return owner === lease && lease.kind === 'cd' && epoch === lease.epoch ? begin('cd', lease) : null
    },
    cancel,
    stageCd(stage: Stage, payload: unknown, nowMs: number) {
      if (stage.kind !== 'cd' || !isPending(stage)) return null
      const preview = parseCdPreview(payload, nowMs)
      const replayOf = pending?.replayOf
      if (!preview || (replayOf && (owner !== replayOf || replayOf.kind !== 'cd'
        || preview.clipId !== replayOf.preview.clipId || preview.revision !== replayOf.preview.revision
        || preview.songId !== replayOf.preview.songId))) {
        cancel(stage)
        return null
      }
      if (!pending || pending.ready) return null
      const ready = Object.freeze({ stage, preview })
      pending.ready = ready
      return ready
    },
    // Call only after the mechanical animation has confirmed a seated disc
    // and has started rotation. This is permission to select an audio owner,
    // not confirmation of autoplay or a DOM media playing event.
    commitCdAfterSeatedAndSpinning(ready: ReadyCd, nowMs: number) {
      if (pending?.ready !== ready || !isPending(ready.stage)) return null
      if (!parseCdPreview(ready.preview, nowMs) || (pending.replayOf && owner !== pending.replayOf)) {
        cancel(ready.stage)
        return null
      }
      return commit(ready.stage, { kind: 'cd', preview: ready.preview, epoch })
    },
    commitEasMusic(stage: Stage) {
      return commit(stage, { kind: 'easmusic', epoch })
    },
    // Only the holder may stop/eject, never a stale DOM event or promise.
    release(lease: Lease) {
      if (owner !== lease || epoch !== lease.epoch) return false
      owner = null
      return true
    },
  }
}