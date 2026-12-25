import type { LegacyAccountView } from './web-account-legacy-view'
import type { WebAccountActor } from './web-account-store'
import { parseWebAccountViewGeneration } from './web-account-session-fence'

type Socket = { readyState: number; send: (data: string) => void; close?: (code?: number, reason?: string) => void }
export type WebAccountSocketLease = Readonly<{ handle: string; actor: Readonly<WebAccountActor> }>
export type LegacyAccountSocketLease=Readonly<{view:LegacyAccountView;origin:string;validate:()=>Promise<boolean>}>
type Resolve = (handle: string) => Promise<WebAccountActor | null>
type Binding = {
  generation: number
  isLive: () => boolean
  check: () => Promise<boolean>
  queue: (data: string) => boolean
  retire: (code?: number) => void
  dispose: () => void
}

/** A non-secret view assertion carried as a WebSocket subprotocol, never a URL or credential. */
export function readWebAccountSocketProtocol(value: string | string[] | undefined) {
  if (typeof value !== 'string') return null
  const match = /^ecfc-account-view-v1\.([a-z0-9_-]{1,80})\.([1-9][0-9]{0,9})$/i.exec(value)
  const generation = parseWebAccountViewGeneration(match?.[2])
  return match && generation !== null ? { containerId: match[1], generation } : null
}

export function readLegacyAccountSocketProtocol(value:string|string[]|undefined){
  if(typeof value!=='string')return null
  const match=/^ecfc-legacy-view-v1\.([a-z0-9_-]{1,80})\.([a-f0-9]{64})$/i.exec(value)
  return match?{ownerId:match[1],sessionVersion:match[2]}:null
}
export async function authorizeWebAccountSocketLease(handle: string, protocol: string | string[] | undefined, resolve: Resolve): Promise<WebAccountSocketLease | null> {
  const view = readWebAccountSocketProtocol(protocol)
  if (!view || !/^[A-Za-z0-9_-]{43}$/.test(handle)) return null
  const actor = await resolve(handle)
  return actor && actor.containerId === view.containerId && actor.generation === view.generation ? { handle, actor: Object.freeze({ ...actor }) } : null
}

const registryKey = Symbol.for('ecfc.web-account.socket-bindings.v1')
type Registry = { sockets: WeakMap<Socket, Binding>; groups: Map<string, Set<Binding>> }
const shared = globalThis as typeof globalThis & { [registryKey]?: Registry }
const registry: Registry = shared[registryKey] ??= { sockets: new WeakMap<Socket, Binding>(), groups: new Map<string, Set<Binding>>() }

function sameActor(a: Readonly<WebAccountActor>, b: WebAccountActor | null) {
  return Boolean(b && a.containerId === b.containerId && a.generation === b.generation && a.slotId === b.slotId && a.userId === b.userId)
}

/** Drop all old sessions in this process immediately after a successful
 * durable switch. Other processes and security revocations are checked against
 * the actual store at each frame admission, not a client event or heartbeat. */
export function revokeWebAccountSockets(containerId: string, generation?: number) {
  for (const binding of [...(registry.groups.get(containerId) ?? [])]) {
    if (generation === undefined || binding.generation !== generation) binding.retire()
  }
}

function legacySocketKey(view:LegacyAccountView,origin:string){return 'legacy:'+origin+':'+view.ownerId+':'+view.sessionVersion}
export function revokeLegacyAccountSockets(view:LegacyAccountView,origin:string){revokeWebAccountSockets(legacySocketKey(view,origin))}
export function attachLegacyAccountSocketFence(socket:Socket,lease:LegacyAccountSocketLease){
  return attachSocketFence(socket,legacySocketKey(lease.view,lease.origin),1,lease.validate)
}
export function attachWebAccountSocketFence(socket: Socket, lease: WebAccountSocketLease, resolve: Resolve) {
  const actor = Object.freeze({ ...lease.actor })
  return attachSocketFence(socket,actor.containerId,actor.generation,async()=>sameActor(actor,await resolve(lease.handle)))
}
function attachSocketFence(socket:Socket,groupKey:string,generation:number,verify:()=>Promise<boolean>){
  let live = true
  let pending: Promise<boolean> | null = null
  let flushing = false
  let outbox: string[] = []
  const removeGroup = () => {
    const group = registry.groups.get(groupKey)
    group?.delete(binding)
    if (!group?.size) registry.groups.delete(groupKey)
  }
  function dispose() {
    live = false
    outbox = []
    removeGroup()
    // Retain the weak-map tombstone: a late async hub result must never
    // fall back to an unguarded send merely because this connection retired.
  }
  function retire(code = 4409) {
    if (!live) return
    dispose()
    try { socket.close?.(code, code === 4409 ? 'account-view-changed' : 'account-check-unavailable') } catch { /* already closed */ }
  }
  function check() {
    if (!live || socket.readyState !== 1) return Promise.resolve(false)
    if (pending) return pending
    pending = Promise.resolve().then(verify).then(current => {
      if (!live) return false
      if (!current) { retire(); return false }
      return socket.readyState === 1
    }).catch(() => { retire(1011); return false }).finally(() => { pending = null })
    return pending
  }
  async function flush() {
    if (flushing || !live) return
    flushing = true
    try {
      while (live && outbox.length) {
        const batch = outbox
        outbox = []
        if (!await check() || !live) return
        // Do not await inside a verified batch. Preserve original frame order.
        for (const data of batch) {
          if (!live || socket.readyState !== 1) return
          try { socket.send(data) } catch { retire(1011); return }
        }
      }
    } finally { flushing = false }
  }
  function queue(data: string) {
    if (!live || socket.readyState !== 1) return false
    if (outbox.length >= 64) { retire(1011); return false }
    outbox.push(data)
    void flush()
    return true
  }
  const binding: Binding = { generation, isLive: () => live && socket.readyState === 1, check, queue, retire, dispose }
  registry.sockets.set(socket, binding)
  const group = registry.groups.get(groupKey) ?? new Set<Binding>()
  group.add(binding)
  registry.groups.set(groupKey, group)
  return binding
}

export function admitWebAccountSocketMessage(socket: Socket) {
  return registry.sockets.get(socket)?.check() ?? Promise.resolve(true)
}

export function sendWebAccountSocketFrame(socket: Socket, data: string) {
  const binding = registry.sockets.get(socket)
  if (binding) return binding.queue(data)
  if (socket.readyState !== 1) return false
  try { socket.send(data); return true } catch { return false }
}
