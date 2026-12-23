import { safeRetryableDbRead } from './db-timeout'

/** Only transient database failures of the optional announcement degrade. */
export function loadCommunityOptionalUpdate<T>(load: () => Promise<T | null>, timeoutMs = 2500) {
  return safeRetryableDbRead('community.home-update', Promise.resolve().then(load), null, timeoutMs)
}
