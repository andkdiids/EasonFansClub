import { prisma } from './prisma'
import { getAuthReadPrisma } from './auth-read-prisma'
import { createWebAccountStore } from './web-account-store'
import { isCurrentWebAccountProof } from './web-account-validity'
import { isIsolatedWebAccountQa } from './web-account-qa-env'
import { webAccountPolicy } from './web-account-web-policy'

// The host must explicitly opt in to the session-aware transport. The
// separate enrollment toggle may be disabled without logging out saved groups.
export const isWebAccountSessionSupported=()=>process.env.WEB_MULTI_ACCOUNT_SESSION_SUPPORT_V1==='1'||isIsolatedWebAccountQa()
export const isWebAccountRuntimeEnabled = () => isWebAccountSessionSupported() && webAccountPolicy().enabled
export const webAccountStore = createWebAccountStore(prisma, isCurrentWebAccountProof, undefined, getAuthReadPrisma)
