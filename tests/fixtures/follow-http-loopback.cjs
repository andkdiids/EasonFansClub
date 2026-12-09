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

// Next-in-Node still uses the real next.config.ts, router, and middleware.
// Omit only the config's optional OpenNext development platform emulator:
// that emulator's auxiliary sockets are explicitly outside this fixture.
if (process.env.FOLLOW_HTTP_NEXT_FIXTURE === '1') {
  const Module = process.getBuiltinModule('node:module')
  const { resolve } = process.getBuiltinModule('node:path')
  const config = resolve(process.cwd(), 'next.config.compiled.js')
  const load = Module._load
  Module._load = function (specifier, parent, isMain) {
    if (specifier === '@opennextjs/cloudflare' && parent?.filename === config) {
      return {
        initOpenNextCloudflareForDev() {
          console.info('[follow-http-fixture] using native Next without the optional Cloudflare development proxy')
        },
      }
    }
    return load.call(this, specifier, parent, isMain)
  }
}
