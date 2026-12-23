import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { chmod, copyFile, link, open, realpath, unlink } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

export const BADGE_GIF_MAX_SOURCE_BYTES = 128 * 1024 * 1024
const sourceKey = /^(badge-gif|activity-gif)\/raw\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/original\.gif$/
const invalidSource = () => new Error('BADGE_GIF_SOURCE_STORAGE_INVALID')

export function createBadgeGifSourceDisk(root = process.env.BADGE_GIF_SOURCE_DIR?.trim()) {
  if (!root || !isAbsolute(root)) return null

  async function target(key: string, bytes: number) {
    const matched = sourceKey.exec(key), id=matched?.[2]
    if (!id || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > BADGE_GIF_MAX_SOURCE_BYTES ||
        await realpath(root!) !== root) throw invalidSource()
    return join(root!, (matched?.[1]==='activity-gif'?'activity-':'')+id + '.gif')
  }

  return {
    async storeSource(key: string, source: string, bytes: number) {
      const output = await target(key, bytes)
      const staging = output + '.' + randomUUID() + '.tmp'
      try {
        await copyFile(source, staging, constants.COPYFILE_EXCL)
        await chmod(staging, 0o640)
        const fd = await open(staging, 'r+')
        try {
          const stat = await fd.stat()
          if (!stat.isFile() || stat.size !== bytes) throw invalidSource()
          await fd.sync()
        } finally { await fd.close() }
        await link(staging, output) // Publish atomically, never replace an existing source.
        if (process.platform !== 'win32') {
          const dir = await open(root!, 'r')
          try { await dir.sync() } finally { await dir.close() }
        }
      } finally { await unlink(staging).catch(() => {}) }
    },

    async openSource(key: string, bytes: number, signal: AbortSignal) {
      signal.throwIfAborted()
      const output = await target(key, bytes)
      const fd = await open(output, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
      try {
        const stat = await fd.stat()
        if (!stat.isFile() || stat.size !== bytes) throw invalidSource()
        signal.throwIfAborted()
        return fd.createReadStream({ signal })
      } catch (error) {
        await fd.close()
        throw error
      }
    },
  }
}
