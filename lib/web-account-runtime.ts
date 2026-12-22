import { prisma } from './prisma'
import { createWebAccountStore } from './web-account-store'
import { isCurrentWebAccountProof } from './web-account-validity'
import { isIsolatedWebAccountQa } from './web-account-qa-env'
import { webAccountPolicy } from './web-account-web-policy'

// Keep hard-disabled until document bootstrap, caches, realtime and the
// browser transport are integrated and validated together.
const identityRuntimeIntegrated = false
// Existing groups remain authenticated when new enrollment is disabled.
export const isWebAccountSessionSupported=()=>identityRuntimeIntegrated||isIsolatedWebAccountQa()
export const isWebAccountRuntimeEnabled = () => isWebAccountSessionSupported() && webAccountPolicy().enabled
export const webAccountStore = createWebAccountStore(prisma, isCurrentWebAccountProof)
