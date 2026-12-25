import { createMusicSourceOwnership } from './angel-gift-audio-ownership'

type Owner = ReturnType<typeof createMusicSourceOwnership>
type Scope = Parameters<Owner['syncIdentity']>[0]
type Lease = NonNullable<ReturnType<Owner['active']>>
type CdLease = Extract<Lease, { kind: 'cd' }>
type PendingCd = { serial: number; stage: NonNullable<ReturnType<Owner['begin']>>; ready?: NonNullable<ReturnType<Owner['stageCd']>>; source?: string }
type Candidate = Readonly<{ campaignId: string; prizeId: string; serial: number }>
type Audio = Pick<HTMLAudioElement, 'src' | 'currentSrc' | 'paused' | 'ended' | 'play' | 'pause'
  | 'load' | 'currentTime' | 'removeAttribute'>
type State = 'ready' | 'starting' | 'playing' | 'paused' | 'ended' | 'blocked' | 'error' | 'empty'

export type CdBridgeSnapshot = Readonly<{
  serial: number | null
  title?: string
  state: State
}>

type Host = {
  // One root-owned player element. Never allocate an element here.
  audio(): Audio | null
  origin(): string
  now(): number
  resolve(candidate: Candidate, signal: AbortSignal): Promise<unknown>
  mediaSource?(streamPath: string): string
  // Called only on a current, committed ownership change, before src changes.
  beforeMediaChange(lease: Lease): void
  change(snapshot: CdBridgeSnapshot): void
}

const id = /^[A-Za-z0-9_-]{1,80}$/

// Guarded bridge for the root provider. The real provider needs an authorized
// resolver and an event/identity adapter reviewed separately before activation.
export function createCdPlayerBridge(host: Host) {
  const ownership = createMusicSourceOwnership()
  let attempt: PendingCd | null = null
  let active: { serial: number; lease: CdLease; audio: Audio; source: string; playAttempt: number } | null = null
  const empty: CdBridgeSnapshot = Object.freeze({ serial: null, state: 'empty' })
  let snapshot = empty

  function publish(serial: number, state: State, title?: string) {
    snapshot = Object.freeze({ serial, state, title })
    host.change(snapshot)
  }
  function showEmpty() {
    snapshot = empty
    host.change(snapshot)
  }
  function current(binding = active) {
    return Boolean(binding && binding === active && ownership.isCurrent(binding.lease)
      && host.audio() === binding.audio)
  }
  function sourceMatches(binding: NonNullable<typeof active>) {
    try {
      return binding.audio.currentSrc === new URL(binding.source, host.origin()).href
    } catch {
      return false
    }
  }
  function unset(binding: NonNullable<typeof active>) {
    // On identity invalidation, an owner token is already revoked; compare
    // the actual owned element before touching it.
    if (host.audio() !== binding.audio) return
    binding.audio.pause()
    binding.audio.removeAttribute('src')
    binding.audio.load()
  }
  function clearAttempt() {
    const a = attempt
    attempt = null
    if (a) ownership.cancel(a.stage)
  }

  async function play(binding: NonNullable<typeof active>) {
    if (!current(binding) || !ownership.canResumeCd(binding.lease, host.now())) return false
    const token = ++binding.playAttempt
    publish(binding.serial, 'starting', binding.lease.preview.title)
    // A subscriber may synchronously invalidate identity when notified.
    if (!current(binding) || token !== binding.playAttempt) return false
    try {
      await binding.audio.play()
      // A late completion must never pause a newly reused shared element.
      return current(binding) && token === binding.playAttempt
    } catch (error) {
      if (current(binding) && token === binding.playAttempt) {
        const blocked = error instanceof Error && error.name === 'NotAllowedError'
        publish(binding.serial, blocked ? 'blocked' : 'error', binding.lease.preview.title)
      }
      return false
    }
  }

  function reset() {
    const binding = active
    active = null
    attempt = null
    ownership.invalidateIdentity()
    if (binding && !ownership.active()) unset(binding)
    showEmpty()
  }

  return {
    activeSnapshot: () => snapshot,
    activeDetails:()=>active&&current(active)?{preview:active.lease.preview,elapsed:active.audio.currentTime}:null,
    pendingSnapshot: () => attempt?.ready && !attempt.stage.signal.aborted
      ? Object.freeze({ serial: attempt.serial, title: attempt.ready.preview.title, state: 'ready' as const }) : null,
    syncIdentity(scope: Scope) {
      // syncIdentity may clear a stage with no previous active owner, so
      // inspect the pending signal as well as the previous lease.
      const prior = ownership.syncIdentity(scope)
      if (attempt?.stage.signal.aborted) {
        attempt = null
        if (!active && snapshot.state === 'ready') showEmpty()
      }
      if (prior && active?.lease === prior) {
        const binding = active
        active = null
        if (!ownership.active()) unset(binding)
        showEmpty()
      }
    },
    invalidateIdentity: reset,
    async preflight(candidate: Candidate) {
      if (!id.test(candidate.campaignId) || !id.test(candidate.prizeId)
        || !Number.isSafeInteger(candidate.serial) || candidate.serial < 1) return false
      const stage = ownership.begin('cd')
      if (!stage || stage.signal.aborted) return false
      const serial = candidate.serial
      const staged: PendingCd = { serial, stage }
      attempt = staged
      try {
        const payload = await host.resolve(Object.freeze({ ...candidate }), stage.signal)
        if (attempt !== staged || stage.signal.aborted) return false
        const ready = ownership.stageCd(stage, payload, host.now())
        if (!ready) { clearAttempt(); if (!active) showEmpty(); return false }
        staged.source = host.mediaSource?.(ready.preview.streamPath) ?? ready.preview.streamPath
        staged.ready = ready
        if (!active) publish(serial, 'ready', ready.preview.title)
        return attempt === staged && !stage.signal.aborted
      } catch {
        if (attempt === staged) { clearAttempt(); if (!active) showEmpty() }
        return false
      }
    },
    cancelPending(serial: number) {
      if (attempt?.serial !== serial) return
      clearAttempt()
      if (!active) showEmpty()
    },
    async commitCdAfterSeatedAndSpinning(serial: number) {
      const staged = attempt
      if (staged?.serial !== serial || !staged.ready || !staged.source) return false
      const audio = host.audio()
      if (!audio) { clearAttempt(); return false }
      const accepted = ownership.commitCdAfterSeatedAndSpinning(staged.ready, host.now())
      attempt = null
      if (accepted?.current.kind !== 'cd') {
        if (!active) showEmpty()
        return false
      }
      const binding = { serial, lease: accepted.current, audio, source: staged.source, playAttempt: 0 }
      active = binding
      host.beforeMediaChange(binding.lease)
      if (!current(binding)) return false
      audio.pause()
      audio.src = binding.source
      audio.load()
      return play(binding)
    },
    // An old UI control may not affect whichever media now owns the element.
    pause(serial: number) {
      const binding = active
      if (!binding || binding.serial !== serial || !current(binding)) return false
      binding.playAttempt += 1
      binding.audio.pause()
      publish(serial, 'paused', binding.lease.preview.title)
      return true
    },
    stop(serial:number){
      const binding=active
      if(!binding||binding.serial!==serial||!current(binding))return false
      binding.playAttempt+=1
      binding.audio.pause()
      binding.audio.currentTime=0
      publish(serial,'paused',binding.lease.preview.title)
      return true
    },
    resume(serial: number) {
      const binding = active
      if (!binding || binding.serial !== serial || snapshot.state === 'ended' || binding.audio.ended) {
        return Promise.resolve(false)
      }
      return play(binding)
    },
    eject(serial: number) {
      const binding = active
      if (!binding || binding.serial !== serial || !current(binding) || !ownership.release(binding.lease)) return false
      active = null
      unset(binding)
      showEmpty()
      return true
    },
    beginEasMusic() {
      clearAttempt()
      if (!active && snapshot.state === 'ready') showEmpty()
      return ownership.begin('easmusic')
    },
    // EasMUSIC resolves its next source before invoking this. Failed
    // validation should cancel its stage, not eject an already playing disc.
    cancelEasMusic: ownership.cancel,
    commitEasMusic(stage: NonNullable<ReturnType<Owner['begin']>>) {
      const accepted = ownership.commitEasMusic(stage)
      if (!accepted) return false
      const displaced = active
      active = null
      attempt = null
      host.beforeMediaChange(accepted.current)
      if (displaced && ownership.isCurrent(accepted.current)) unset(displaced)
      showEmpty()
      return ownership.isCurrent(accepted.current)
    },
    // Return true when the provider must not feed this event to its
    // EasMUSIC queue. Check both element identity and resolved source.
    onMediaEvent(audio: Audio, event: 'playing' | 'pause' | 'ended' | 'error') {
      const binding = active
      if (!binding || binding.audio !== audio || !current(binding)) return false
      if (!sourceMatches(binding)) return true
      if (event === 'playing' && !audio.paused && !audio.ended) publish(binding.serial, 'playing', binding.lease.preview.title)
      if (event === 'pause' && audio.paused && !audio.ended && snapshot.state === 'playing') {
        publish(binding.serial, 'paused', binding.lease.preview.title)
      }
      if (event === 'ended' && audio.ended) publish(binding.serial, 'ended', binding.lease.preview.title)
      if (event === 'error') publish(binding.serial, 'error', binding.lease.preview.title)
      return true
    },
    canSampleLevels(visible: boolean) {
      return Boolean(visible && active && current(active) && snapshot.state === 'playing'
        && sourceMatches(active) && !active.audio.paused && !active.audio.ended)
    },
  }
}