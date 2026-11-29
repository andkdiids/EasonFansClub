import type { ShunDiagEntry } from './shun-diagnostics'

/**
 * 进程内受控诊断环：不落库、不写盘，重启即清空。
 * 仅用于管理员定位旧版 WebKit 兼容性问题，不承载任何业务数据。
 */
const MAX_ENTRIES = 200
const entries: ShunDiagEntry[] = []

let windowStart = Date.now()
let windowCount = 0
const MAX_PER_MINUTE = 40

export function acceptShunDiagReport(entry: ShunDiagEntry): boolean {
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

export function listShunDiagReports(): ShunDiagEntry[] {
  return entries.slice(-MAX_ENTRIES)
}
