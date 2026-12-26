import { sendWebAccountSocketFrame } from './web-account-socket-fence'
import { getUnreadSummaryAfterCurrentLoad, type UnreadSummary } from '@/lib/notifications'
import { prisma } from '@/lib/prisma'
import { hasAdminPermission } from '@/lib/admin-permissions'
import type { RealtimeChange, RealtimeEvent } from '@/lib/realtime-protocol'

export type RealtimeSocket = {
  readyState: number
  send: (data: string) => void
  close?: (code?: number, reason?: string) => void
}

const REALTIME_DEBOUNCE_MS = 650
const REALTIME_MAX_WAIT_MS = 2500

type RealtimeDetail = { conversationId?: string; feedbackId?: string; requestId?: string; recalledMessageId?: string }

type PendingRealtimeUpdate = {
  changes: Set<RealtimeChange>
  conversationIds: Set<string>
  feedbackIds: Set<string>
  requestIds: Set<string>
  recalledMessageIds: Set<string>
  debounceTimer: ReturnType<typeof setTimeout> | null
  maxWaitTimer: ReturnType<typeof setTimeout> | null
}

function createPendingUpdate(): PendingRealtimeUpdate {
  return {
    changes: new Set(),
    conversationIds: new Set(),
    feedbackIds: new Set(),
    requestIds: new Set(),
    recalledMessageIds: new Set(),
    debounceTimer: null,
    maxWaitTimer: null,
  }
}

function safeSend(socket: RealtimeSocket, event: RealtimeEvent) {
  return sendWebAccountSocketFrame(socket, JSON.stringify(event))
}

export class RealtimeHub {
  private readonly connections = new Map<string, Set<RealtimeSocket>>()

  add(userId: string, socket: RealtimeSocket) {
    const userConnections = this.connections.get(userId) || new Set<RealtimeSocket>()
    userConnections.add(socket)
    this.connections.set(userId, userConnections)
    return () => this.remove(userId, socket)
  }

  remove(userId: string, socket: RealtimeSocket) {
    const userConnections = this.connections.get(userId)
    if (!userConnections) return
    userConnections.delete(socket)
    if (!userConnections.size) this.connections.delete(userId)
  }

  publish(userId: string, event: RealtimeEvent) {
    const userConnections = this.connections.get(userId)
    if (!userConnections) return 0
    let sent = 0
    for (const socket of userConnections) {
      if (safeSend(socket, event)) {
        sent += 1
      } else {
        userConnections.delete(socket)
      }
    }
    if (!userConnections.size) this.connections.delete(userId)
    return sent
  }

  broadcast(event: RealtimeEvent) {
    let sent = 0
    for (const userId of this.connections.keys()) sent += this.publish(userId, event)
    return sent
  }

  getUserIds() {
    return Array.from(this.connections.keys())
  }

  getConnectionCount(userId?: string) {
    if (userId) return this.connections.get(userId)?.size || 0
    return Array.from(this.connections.values()).reduce((total, sockets) => total + sockets.size, 0)
  }
}

/** Socket events must use the same current permission scope as HTTP/SSR.
 * An unavailable actor/permission lookup is an unavailable summary, not zero. */
export async function loadRealtimeUnreadSummary(userId: string): Promise<UnreadSummary> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, status: true, isDeleted: true },
  })
  if (!user || user.status !== 'ACTIVE' || user.isDeleted) throw new Error('Realtime summary actor unavailable')
  const canReview = await hasAdminPermission(user)
  return getUnreadSummaryAfterCurrentLoad(user.id, canReview)
}

export class RealtimePublisher {
  private readonly pending = new Map<string, PendingRealtimeUpdate>()
  private readonly flushing = new Set<string>()

  constructor(
    private readonly hub: RealtimeHub,
    private readonly loadSummary: (userId: string) => Promise<UnreadSummary> = loadRealtimeUnreadSummary,
  ) {}

  emit(userId: string, change: RealtimeChange, detail: RealtimeDetail = {}) {
    if (!userId || !this.hub.getConnectionCount(userId)) return
    const pending = this.pending.get(userId) || createPendingUpdate()
    pending.changes.add(change)
    if (detail.conversationId) pending.conversationIds.add(detail.conversationId)
    if (detail.feedbackId) pending.feedbackIds.add(detail.feedbackId)
    if (detail.requestId) pending.requestIds.add(detail.requestId)
    if (detail.recalledMessageId) pending.recalledMessageIds.add(detail.recalledMessageId)
    this.pending.set(userId, pending)
    if (this.flushing.has(userId)) return

    if (!pending.debounceTimer) {
      pending.debounceTimer = setTimeout(() => void this.flush(userId), REALTIME_DEBOUNCE_MS)
    }
    if (!pending.maxWaitTimer) {
      pending.maxWaitTimer = setTimeout(() => void this.flush(userId), REALTIME_MAX_WAIT_MS)
    }
  }

  emitMany(userIds: Iterable<string>, change: RealtimeChange, detail: RealtimeDetail = {}) {
    for (const userId of new Set(userIds)) this.emit(userId, change, detail)
  }

  async sendInitial(userId: string, socket: RealtimeSocket) {
    const updatedAt = new Date().toISOString()
    const summary = await this.loadSummary(userId)
    return safeSend(socket, {
      type: 'unread-summary',
      summary,
      changed: [],
      updatedAt,
      initial: true,
    })
  }

  broadcastChange(change: RealtimeChange) {
    for (const userId of this.hub.getUserIds()) this.emit(userId, change)
  }

  private async flush(userId: string) {
    if (this.flushing.has(userId)) return
    const pending = this.pending.get(userId)
    if (!pending) return
    this.pending.delete(userId)
    if (pending.debounceTimer) clearTimeout(pending.debounceTimer)
    if (pending.maxWaitTimer) clearTimeout(pending.maxWaitTimer)
    if (!this.hub.getConnectionCount(userId)) return

    this.flushing.add(userId)
    const updatedAt = new Date().toISOString()
    try {
      const summary = await this.loadSummary(userId)
      const newer = this.pending.get(userId)
      if (newer) {
        // Carry forward IDs from an invalidated read; don't publish its obsolete count.
        for (const change of pending.changes) newer.changes.add(change)
        for (const id of pending.conversationIds) newer.conversationIds.add(id)
        for (const id of pending.feedbackIds) newer.feedbackIds.add(id)
        for (const id of pending.requestIds) newer.requestIds.add(id)
        for (const id of pending.recalledMessageIds) newer.recalledMessageIds.add(id)
        return
      }
      this.hub.publish(userId, {
        type: 'unread-summary',
        summary,
        changed: Array.from(pending.changes),
        conversationIds: Array.from(pending.conversationIds),
        feedbackIds: Array.from(pending.feedbackIds),
        requestIds: Array.from(pending.requestIds),
        ...(pending.recalledMessageIds.size ? { recalledMessageIds: Array.from(pending.recalledMessageIds) } : {}),
        updatedAt,
      })
    } catch (error) {
      // The HTTP API remains the fallback source of truth. A failed summary
      // read must not make a successful business write fail.
      console.error('[realtime.summary]', error)
      // Keep the last successful client counts and request one authoritative HTTP retry.
      this.hub.publish(userId, { type: 'notification-changed', changed: Array.from(pending.changes), updatedAt })
    } finally {
      this.flushing.delete(userId)
      if (this.pending.has(userId)) void this.flush(userId)
    }
  }
}

type RealtimeGlobalState = {
  hub: RealtimeHub
  publisher: RealtimePublisher
}

const globalWithRealtime = globalThis as typeof globalThis & { __ecfcRealtime?: RealtimeGlobalState }
const realtimeState = globalWithRealtime.__ecfcRealtime || (() => {
  const hub = new RealtimeHub()
  const publisher = new RealtimePublisher(hub)
  const state = { hub, publisher }
  globalWithRealtime.__ecfcRealtime = state
  return state
})()

export const realtimeHub = realtimeState.hub
export const realtimePublisher = realtimeState.publisher

export function emitRealtime(userId: string, change: RealtimeChange, detail?: RealtimeDetail) {
  realtimePublisher.emit(userId, change, detail)
}

export function emitRealtimeMany(userIds: Iterable<string>, change: RealtimeChange, detail?: RealtimeDetail) {
  realtimePublisher.emitMany(userIds, change, detail)
}

export function broadcastRealtimeChange(change: RealtimeChange) {
  realtimePublisher.broadcastChange(change)
}

export async function emitRealtimeToAdmins(change: RealtimeChange, detail?: RealtimeDetail) {
  const administrators = await prisma.user.findMany({
    where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] }, status: 'ACTIVE', isDeleted: false },
    select: { id: true },
  })
  emitRealtimeMany(administrators.map((administrator) => administrator.id), change, detail)
}
