import { readFileSync } from 'node:fs'
import { shunItemsFeatureEnabled } from './shun-item-config'

const productionFloor = '/home/apps/easonfansclub/shared/.shun-escrow-floor'
let nextCheck = 0
let floorVerified = false

/** The protected release action writes this only once both runtimes are healthy. */
export function isShunPackRuntimeReady() {
  if (process.env.NODE_ENV !== 'production') return process.env.SHUN_ITEM_PACK_ENABLED === 'true'
  const now = Date.now()
  if (now >= nextCheck) {
    nextCheck = now + 5000
    try {
      floorVerified = readFileSync(productionFloor, 'utf8').trim() === 'shun-escrow-v1'
    } catch {
      floorVerified = false
    }
  }
  return floorVerified
}

export function canBuyShunPack() {
  return shunItemsFeatureEnabled() && isShunPackRuntimeReady()
}
