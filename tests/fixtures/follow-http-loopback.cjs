'use strict'

// Test runner and Next children can connect only to this disposable DB and
// HTTP origin. Never use this preload for an application deployment.
if (process.env.FOLLOW_HTTP_QA !== '1') throw new Error('Loopback fixture guard requires explicit opt-in')
const { Socket } = process.getBuiltinModule('node:net')
const original = Socket.prototype.connect
Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0]
  const normalized = typeof first === 'object' && first !== null
    ? first : { port: first, host: typeof args[1] === 'string' ? args[1] : '127.0.0.1' }
  const host = normalized.host ?? '127.0.0.1'
  const port = Number(normalized.port)
  if (normalized.path || !['127.0.0.1', '::1'].includes(host) || ![3306, 31827].includes(port)) {
    throw new Error('Non-fixture network destination refused')
  }
  return original.apply(this, args)
}
