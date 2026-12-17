import {AsyncLocalStorage} from 'node:async_hooks'

// Next installs this during normal bootstrap; direct handler tests do not run that entry point.
;(globalThis as typeof globalThis & {AsyncLocalStorage?: typeof AsyncLocalStorage}).AsyncLocalStorage ??= AsyncLocalStorage
