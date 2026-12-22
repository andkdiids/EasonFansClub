export type AccountDraftStatus = 'clean' | 'unsaved' | 'busy'
export type AccountDraftChoice = 'save' | 'discard' | 'cancel'

type ActiveDraft = Readonly<{
  ownerId: string
  status: () => AccountDraftStatus
  /** Must acknowledge persistence under the registered owner, never merely queue a save. */
  save: () => Promise<boolean>
  /** A retired document may persist only owner-scoped local data, never its old cloud session. */
  recoverLocal?: () => Promise<boolean>
  /** Only local unstored changes may be discarded. */
  discard: () => boolean
  /** Immutable snapshot of the unsaved editor state for a deferred discard. */
  fingerprint?: () => string
}>

export type AccountDraftTransitionPlan = Readonly<{
  valid: () => boolean
  confirm: () => boolean
  cancel: () => void
}>

/** Own one instance per document and retain the old owner until reconciliation finishes. */
export function createAccountDraftGuard() {
  const active = new Map<symbol, ActiveDraft>()
  let revision = 0
  let running = false
  return {
    add(draft: ActiveDraft) {
      const key = Symbol()
      active.set(key, Object.freeze({ ...draft }))
      revision += 1
      return () => {
        if (active.delete(key)) revision += 1
      }
    },
    status(ownerId: string): AccountDraftStatus {
      if (!ownerId || running) return 'busy'
      try {
        const drafts = [...active.values()]
        if (drafts.some((draft) => draft.ownerId !== ownerId || draft.status() === 'busy')) return 'busy'
        return drafts.some((draft) => draft.status() === 'unsaved') ? 'unsaved' : 'clean'
      } catch { return 'busy' }
    },
    /** The old server view has already been revoked. A verified local snapshot
     * is the only acceptable recovery; never call normal save or discard. */
    async recoverRetired(ownerId: string) {
      if (!ownerId || running) return false
      running = true
      try {
        const original = revision
        const drafts = [...active.values()]
        if (drafts.some(draft => draft.ownerId !== ownerId || draft.status() === 'busy')) return false
        for (const draft of drafts) {
          if (original !== revision || draft.status() === 'busy') return false
          if (draft.status() === 'clean') continue
          if (!draft.recoverLocal || !draft.fingerprint) return false
          const fingerprint = draft.fingerprint()
          if (!await draft.recoverLocal() || original !== revision || draft.fingerprint() !== fingerprint || draft.status() !== 'clean') return false
        }
        return original === revision && drafts.every(draft=>draft.status()==='clean')
      } catch { return false }
      finally { running = false }
    },
    /** Save first if requested; defer all local discard until a successful
     * server identity change. Failed/uncertain mutation never discards content. */
    async plan(ownerId: string, choose: (numberOfDrafts: number) => Promise<AccountDraftChoice>): Promise<AccountDraftTransitionPlan | null> {
      if (!ownerId || running) return null
      running = true
      let handedOff = false
      try {
        const original = revision
        const drafts = [...active.values()]
        if (drafts.some((draft) => draft.ownerId !== ownerId || draft.status() === 'busy')) return null
        const unsaved = drafts.filter((draft) => draft.status() === 'unsaved')
        const choice = unsaved.length ? await choose(unsaved.length) : 'save'
        if (original !== revision || choice === 'cancel' || (choice !== 'save' && choice !== 'discard')) return null
        const deferred = new Map<ActiveDraft, string>()
        for (const draft of unsaved) {
          if (original !== revision || draft.status() === 'busy') return null
          if (draft.status() === 'clean') continue
          if (choice === 'save') {
            if (!await draft.save()) return null
          } else {
            if (!draft.fingerprint) return null
            deferred.set(draft, draft.fingerprint())
          }
        }
        let closed = false
        const valid = () => {
          if (closed || original !== revision) return false
          try {
            return drafts.every((draft) => draft.status() === 'clean' ||
              (draft.status() === 'unsaved' && deferred.has(draft) && draft.fingerprint?.() === deferred.get(draft)))
          } catch { return false }
        }
        const cancel = () => {
          if (closed) return
          closed = true
          running = false
        }
        if (!valid()) return null
        handedOff = true
        return {
          valid,
          cancel,
          confirm() {
            try {
              if (!valid()) return false
              for (const draft of deferred.keys()) {
                if (draft.status() === 'unsaved' && !draft.discard()) return false
              }
              return true
            } finally { cancel() }
          },
        }
      } catch { return null }
      finally { if (!handedOff) running = false }
    },
    async prepare(ownerId: string, choose: (numberOfDrafts: number) => Promise<AccountDraftChoice>) {
      if (!ownerId || running) return false
      running = true
      try {
        const original = revision
        const drafts = [...active.values()]
        if (drafts.some((draft) => draft.ownerId !== ownerId || draft.status() === 'busy')) return false
        const unsaved = drafts.filter((draft) => draft.status() === 'unsaved')
        if (!unsaved.length) return true
        const choice = await choose(unsaved.length)
        if (original !== revision || choice === 'cancel' || (choice !== 'save' && choice !== 'discard')) return false
        for (const draft of unsaved) {
          if (original !== revision || draft.status() === 'busy') return false
          if (draft.status() === 'clean') continue
          const handled = choice === 'save' ? await draft.save() : draft.discard()
          if (!handled) return false
        }
        return original === revision && drafts.every((draft) => draft.status() === 'clean')
      } catch {
        return false
      } finally {
        running = false
      }
    },
  }
}

// One registry per browser document; never call it to persist data on the server.
export const webAccountDocumentDraftGuard = createAccountDraftGuard()
