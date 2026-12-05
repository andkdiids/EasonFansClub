export const MEMOIR_POSITION_KEY = 'ecfc:memoir-position:v1'
const TTL_MS = 7 * 24 * 60 * 60 * 1000
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function storageOrNone(): Store | undefined {
  try { return typeof window === 'undefined' ? undefined : window.localStorage } catch { return undefined }
}

function validScope(scope: string) { return /^[a-f0-9]{32}$/.test(scope) }

export function clearMemoirPosition(storage = storageOrNone()) {
  try { storage?.removeItem(MEMOIR_POSITION_KEY) } catch { /* optional storage */ }
}

export function readMemoirPosition(scope: string, finalPage: number, storage = storageOrNone(), now = Date.now()) {
  if (!validScope(scope) || !storage) return 0
  try {
    const value = JSON.parse(storage.getItem(MEMOIR_POSITION_KEY) ?? 'null')
    if (value?.scope === scope && Number.isSafeInteger(value.page) && value.page >= 0 && value.page <= finalPage &&
      Number.isFinite(value.savedAt) && value.savedAt <= now && now - value.savedAt <= TTL_MS) return value.page as number
  } catch { /* JSON corruption is a miss */ }
  clearMemoirPosition(storage)
  return 0
}

export function saveMemoirPosition(scope: string, page: number, finalPage: number, storage = storageOrNone(), now = Date.now()) {
  if (!validScope(scope) || !Number.isSafeInteger(page) || page < 0 || page > finalPage) return
  try { storage?.setItem(MEMOIR_POSITION_KEY, JSON.stringify({ scope, page, savedAt: now })) } catch { /* optional storage */ }
}
