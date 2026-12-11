import { shunItemsFeatureEnabled } from './shun-item-config'

/** Reconstructed Phase B is a QA-only candidate. No marker can activate it in production. */
export function isShunPackRuntimeReady() {
  return process.env.NODE_ENV !== 'production' && process.env.SHUN_ITEM_PACK_ENABLED === 'true'
}

export function canBuyShunPack() {
  return shunItemsFeatureEnabled() && isShunPackRuntimeReady()
}
