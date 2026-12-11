import { shunItemsFeatureEnabled } from './shun-item-config'
import { isShunPackRuntimeReady as isShunPackQaReady } from './shun-pack-runtime-state'
import { hasShunPackLaunchPermit } from './shun-pack-service-attestation'

/** Starting a new purchase or challenge is separate from servicing existing records. */
export function isShunPackRuntimeReady() {
  if (process.env.NODE_ENV !== 'production') return isShunPackQaReady()
  const sha = process.env.DEPLOY_SHA
  return typeof sha === 'string' && hasShunPackLaunchPermit(process.cwd(), sha)
}

export function canBuyShunPack() {
  return shunItemsFeatureEnabled() && isShunPackRuntimeReady()
}
