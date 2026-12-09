/** Strict disposable service fixture guard; never accept the app's DATABASE_URL. */
export function assertLoopbackFollowQa(value: string | undefined, environment?: string) {
  if (environment === 'production') throw new Error('Follow benchmark is disabled in production')
  let url: URL
  try { url = new URL(value ?? '') }
  catch { throw new Error('Supply the dedicated disposable Follow MySQL QA URL') }
  // Inspect the original spelling as URL normalization can accept encoded or unusual host forms.
  if (!/^mysql:\/\/ecfc_follow_perf_qa:[A-Za-z0-9_-]{20,}@127\.0\.0\.1:[0-9]{2,5}\/ecfc_follow_perf_qa\?connection_limit=8$/.test(value ?? '')
    || url.hostname !== '127.0.0.1' || Number(url.port) < 1024 || Number(url.port) > 65535) {
    throw new Error('Follow benchmark requires its exact limited loopback account, schema and pool')
  }
  return url.toString()
}
