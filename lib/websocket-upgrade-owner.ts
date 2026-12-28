import { createServer, type IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'

/**
 * Next's custom-server request handler lazily registers its own upgrade listener
 * on options.httpServer (or req.socket.server). That listener may run ordinary
 * page middleware while our asynchronous WebSocket authentication is in flight.
 * Give Next an unbound server for its listener instead. The public server alone
 * owns application upgrades; development HMR may be explicitly forwarded.
 */
export function createNextUpgradeBridge() {
  const httpServer = createServer()
  return {
    httpServer,
    forward(request: IncomingMessage, socket: Duplex, head: Buffer) {
      return httpServer.emit('upgrade', request, socket, head)
    },
  }
}

export function isNextDevelopmentHmrUpgrade(pathname: string, dev: boolean) {
  return dev && pathname === '/_next/webpack-hmr'
}
