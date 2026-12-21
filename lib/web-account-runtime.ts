import { prisma } from './prisma'
import { createWebAccountStore } from './web-account-store'
import { isCurrentWebAccountProof } from './web-account-validity'
import { webAccountPolicy } from './web-account-web-policy'

// Keep hard-disabled until document bootstrap, caches, realtime and the
// browser transport are integrated and validated together.
const identityRuntimeIntegrated = false
export const isWebAccountRuntimeEnabled = () => identityRuntimeIntegrated && webAccountPolicy().enabled
export const webAccountStore = createWebAccountStore(prisma, isCurrentWebAccountProof)
