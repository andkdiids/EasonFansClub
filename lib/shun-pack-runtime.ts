import { shunItemsFeatureEnabled } from './shun-item-config'

import { isShunPackRuntimeReady } from './shun-pack-runtime-state'

export { isShunPackRuntimeReady } from './shun-pack-runtime-state'

export function canBuyShunPack() {
  return shunItemsFeatureEnabled() && isShunPackRuntimeReady()
}
