import { createConnection } from 'node:net'

export type BadgeGifRole = 'web' | 'worker'
export type BadgeGifGrant = { secretId: string; secretKey: string; token: string; expiresAt: number }
const unavailable = () => new Error('BADGE_GIF_STORAGE_AUTH_UNAVAILABLE')
const sockets = {
  web: '/run/ecfc-gif-web/credentials.sock',
  worker: '/run/ecfc-gif-worker/credentials.sock',
} as const

export function readBadgeGifGrant(path: string, now = () => Math.floor(Date.now() / 1000)): Promise<BadgeGifGrant> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ path })
    let payload = ''
    let finished = false
    const timer = setTimeout(() => fail(), 1500)
    function fail() {
      if (finished) return
      finished = true
      clearTimeout(timer)
      socket.destroy()
      reject(unavailable())
    }
    socket.setEncoding('utf8')
    socket.once('error', fail)
    socket.once('close', fail)
    socket.on('data', (chunk: string) => {
      payload += chunk
      if (Buffer.byteLength(payload, 'utf8') > 8192) fail()
    })
    socket.once('end', () => {
      if (finished) return
      try {
        const grant = JSON.parse(payload) as Partial<BadgeGifGrant>
        const { secretId, secretKey, token, expiresAt } = grant
        const seconds = now()
        if (Object.keys(grant).length !== 4 ||
          typeof secretId !== 'string' || !secretId || typeof secretKey !== 'string' || !secretKey ||
          typeof token !== 'string' || !token || typeof expiresAt !== 'number' ||
          !Number.isSafeInteger(expiresAt) || expiresAt <= seconds + 15 || expiresAt > seconds + 1830) return fail()
        finished = true
        clearTimeout(timer)
        socket.destroy()
        resolve({ secretId, secretKey, token, expiresAt })
      } catch { fail() }
    })
  })
}

export function requestBadgeGifGrant(role: BadgeGifRole) {
  return readBadgeGifGrant(sockets[role])
}
