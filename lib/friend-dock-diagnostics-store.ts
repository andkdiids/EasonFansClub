import type { FriendDockDiagEntry } from './friend-dock-diagnostics'

/**
 * 进程内受控诊断环：不落库、不写盘，重启即清空。
 * 只承载旧版 WebKit 布局排障所需的枚举 / 数值字段。
 */
const MAX_ENTRIES = 200
const entries: FriendDockDiagEntry[] = []

let windowStart = Date.now()
let windowCount = 0
const MAX_PER_MINUTE = 40

export function acceptFriendDockDiagReport(entry: FriendDockDiagEntry): boolean {
  const now = Date.now()
  if (now - windowStart >= 60_000) {
    windowStart = now
    windowCount = 0
  }
  if (windowCount >= MAX_PER_MINUTE) return false
  windowCount += 1
  entries.push(entry)
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES)
  return true
}

export function listFriendDockDiagReports(): FriendDockDiagEntry[] {
  return entries.slice(-MAX_ENTRIES)
}
