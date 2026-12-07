import 'server-only'
import { getSalonOptions } from './salon'
import { createPublicRead } from './public-read-cache'

// Only the published concert navigation taxonomy is shared. Feed rows,
// user favorites, composer choices, and authorization are fetched separately.
const catalog = createPublicRead(getSalonOptions, { freshMs: 15_000, maxAgeMs: 45_000 })
export const getPublicSalonOptions = catalog.read
export const invalidatePublicSalonOptions = catalog.invalidate
