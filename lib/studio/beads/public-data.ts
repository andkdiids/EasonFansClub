import { createDefaultLayerStack, defaultBeadSettings, normalizeBeadProjectData } from './compat'
import type { BeadProjectData, BeadSettings } from './types'

/** Expose only the public pattern, never a reference source or editor draft.
 * Normalization alone is insufficient: it retains reference layers and uses
 * a raw spread in settings for backward-compatible owner editing. */
export function publicBeadProjectData(input: unknown): BeadProjectData | null {
  const data = normalizeBeadProjectData(input)
  if (!data) return null
  const settings = Object.fromEntries(Object.keys(defaultBeadSettings).map(key => [key, data.settings[key as keyof BeadSettings]])) as BeadSettings
  return {
    version: data.version,
    tool: 'beads',
    settings,
    pattern: { width: data.pattern.width, height: data.pattern.height, cells: data.pattern.cells, palette: data.pattern.palette },
    completed: [],
    layers: createDefaultLayerStack(),
    ...(data.legacyOversize ? { legacyOversize: true } : {}),
  }
}
