import { webAccountDocumentDraftGuard } from './web-account-draft-guard'
import { openWebAccountTabChannel } from './web-account-tab-channel'
import { createUUID } from './utils/uuid'

const channelName = 'ecfc:web-account-draft-preflight:v1'
type State = 'pending' | 'ready' | 'blocked'
type PreflightMessage =
  | { kind: 'prepare'; requestId: string; sender: string }
  | { kind: 'state'; requestId: string; sender: string; state: State }
const idFormat = /^[0-9a-f-]{36}$/i
let documentId: string | null = null

function ownDocumentId() {
  return documentId ??= createUUID()
}
function parseMessage(value: unknown): PreflightMessage | null {
  if (!value || typeof value !== 'object') return null
  const m = value as Partial<PreflightMessage>
  if (typeof m.requestId !== 'string' || !idFormat.test(m.requestId) ||
      typeof m.sender !== 'string' || !idFormat.test(m.sender)) return null
  if (m.kind === 'prepare') return { kind: 'prepare', requestId: m.requestId, sender: m.sender }
  if (m.kind === 'state' && ['pending', 'ready', 'blocked'].includes(m.state ?? '')) return { kind: 'state', requestId: m.requestId, sender: m.sender, state: m.state as State }
  return null
}

/** Respond only with a nonce, document ID and readiness; never transfer
 * user identity, media, draft content, credentials or a new account view. */
export function listenForOtherDocumentDrafts(ownerId: string, enabled = true) {
  if (!enabled) return null
  // Older iOS may lack randomUUID; createUUID uses secure getRandomValues.
  // If neither is allowed, do not mount a coordination channel or crash the shell.
  let self: string
  try { self = ownDocumentId() } catch { return null }
  let closed = false
  let preparing = false
  const channel = openWebAccountTabChannel(channelName, (value) => { void receive(value) })
  if (!channel) return null
  async function receive(value: unknown) {
    const request = parseMessage(value)
    if (!request || request.kind !== 'prepare' || request.sender === self || closed) return
    const send = (state: State) => {
      if (!closed) channel?.post({ kind: 'state', requestId: request.requestId, sender: self, state } satisfies PreflightMessage)
    }
    const guard = webAccountDocumentDraftGuard
    const status = guard.status(ownerId)
    if (preparing || status === 'busy') { send('blocked'); return }
    if (status === 'clean') { send('ready'); return }
    // Existing draft autosave is user-authorized. Save only the original
    // account's draft and never perform a remote discard.
    preparing = true
    send('pending')
    try {
      const plan = await guard.plan(ownerId, async () => 'save')
      const ready = plan?.confirm() ?? false
      send(ready ? 'ready' : 'blocked')
    } catch { send('blocked') }
    finally { preparing = false }
  }
  return () => { closed = true; channel.close() }
}

/** Awake editors answer before switching. A sleeping/restored document is
 * additionally fenced by the server and retains unsaved local state. */
export async function prepareOtherDocumentDrafts(
  discoveryMs = 750, timeoutMs = 9_000,
): Promise<boolean> {
  let self: string, requestId: string
  try { self = ownDocumentId(); requestId = createUUID() } catch { return false }
  return new Promise<boolean>((resolve) => {
    const states = new Map<string, State>()
    let discovered = false
    let finished = false
    function finish(approved: boolean) {
      if (finished) return
      finished = true
      clearTimeout(discovery); clearTimeout(timeout)
      channel?.close()
      resolve(approved)
    }
    function evaluate() {
      if ([...states.values()].includes('blocked')) return finish(false)
      if (discovered && ![...states.values()].includes('pending')) finish(true)
    }
    const channel = openWebAccountTabChannel(channelName, (value) => {
      const message = parseMessage(value)
      if (!message || message.kind !== 'state' || message.requestId !== requestId || message.sender === self) return
      const previous = states.get(message.sender)
      if (previous === 'blocked' || previous === 'ready') return
      states.set(message.sender, message.state)
      evaluate()
    })
    if (!channel) { resolve(false); return }
    const discovery = setTimeout(() => { discovered = true; evaluate() }, discoveryMs)
    const timeout = setTimeout(() => finish(false), timeoutMs)
    if (!channel.post({ kind: 'prepare', requestId, sender: self } satisfies PreflightMessage)) finish(false)
  })
}