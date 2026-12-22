export type AccountDraftStatus = 'clean' | 'unsaved' | 'busy'
export type AccountDraftChoice = 'save' | 'discard' | 'cancel'

type ActiveDraft = Readonly<{
  ownerId: string
  status: () => AccountDraftStatus
  /** Must acknowledge persistence under the registered owner, never merely queue a save. */
  save: () => Promise<boolean>
  /** Only local unstored changes may be discarded. */
  discard: () => boolean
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
