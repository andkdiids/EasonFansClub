import { createServer } from 'node:net'

export function activationDescriptors(env, pid = process.pid) {
  const names = env.LISTEN_FDNAMES?.split(':')
  if (env.LISTEN_PID !== String(pid) || env.LISTEN_FDS !== '2' || names?.length !== 2 ||
      new Set(names).size !== 2 || !names.includes('gif-web') || !names.includes('gif-worker')) {
    throw Error('GIF_ACTIVATION_INVALID')
  }
  return { web: 3 + names.indexOf('gif-web'), worker: 3 + names.indexOf('gif-worker') }
}

export function grantServer(issue) {
  const server = createServer(socket => {
    socket.on('error', () => socket.destroy())
    socket.on('data', () => socket.destroy())
    socket.setTimeout(8000, () => socket.destroy())
    void Promise.resolve().then(issue).then(grant => {
      if (socket.destroyed) return
      const data = JSON.stringify(grant)
      if (Buffer.byteLength(data, 'utf8') > 8192) return socket.destroy()
      socket.end(data)
    }).catch(() => socket.destroy())
  })
  server.maxConnections = 32
  return server
}
