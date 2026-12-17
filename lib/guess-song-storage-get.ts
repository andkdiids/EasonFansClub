import { parseAudioRangeHeader } from './protected-audio'
import { createGuessSongSignedUrl } from './guess-song-storage'

/** Only use the fast path for private, already authorized audio GET requests. */
export async function streamGuessSongStorageGet(
  request: Request,
  getSignedUrl: () => Promise<string>,
  fetchObject: typeof fetch = fetch,
  getLegacyResponse?: () => Promise<Response>,
) {
  const out = new Headers({
    'Cache-Control': 'private, no-store',
    'Accept-Ranges': 'bytes',
    'Content-Type': 'audio/mpeg',
    'Content-Disposition': 'inline',
  })
  const response = (status: number) => new Response(null, { status, headers: out })
  const range = request.headers.get('range')?.trim()
  if (range && (!/^bytes=(?:[0-9]{1,16}-[0-9]{0,16}|-[0-9]{1,16})$/.test(range) ||
      /^bytes=-0+$/.test(range) || (range.match(/\d+/g) ?? []).some(part => !Number.isSafeInteger(Number(part))))) {
    return getLegacyResponse ? getLegacyResponse() : response(416)
  }

  const startedAt = performance.now()
  const headerTimeout = new AbortController()
  const timer = setTimeout(() => headerTimeout.abort(), 15_000)
  let upstream: Response
  let signedAt = startedAt
  try {
    const url = await getSignedUrl()
    signedAt = performance.now()
    const headers = new Headers({ 'Accept-Encoding': 'identity' })
    if (range) headers.set('Range', range)
    upstream = await fetchObject(url, {
      method: 'GET', headers,
      signal: AbortSignal.any([request.signal, headerTimeout.signal]),
      cache: 'no-store', redirect: 'error',
    })
  } catch {
    // Do not amplify an outage by automatically retrying. A new playback can retry.
    return response(502)
  } finally {
    clearTimeout(timer)
  }

  const headersAt = performance.now()
  out.set('Server-Timing', [
    'audio_store;dur=' + Math.round(headersAt - startedAt),
    'listen_sign;dur=' + Math.round(signedAt - startedAt),
    'listen_store_headers;dur=' + Math.round(headersAt - signedAt),
  ].join(', '))
  const finish = (status: number, compatibilityFallback = false) => {
    void upstream.body?.cancel().catch(() => undefined)
    return compatibilityFallback && getLegacyResponse && !request.signal.aborted ? getLegacyResponse() : response(status)
  }
  const contentRange = upstream.headers.get('content-range')
  if (upstream.status === 416) {
    if (contentRange && /^bytes \*\/[0-9]+$/.test(contentRange)) {
      out.set('Content-Range', contentRange)
      out.set('Content-Length', '0')
      return finish(416)
    }
    return finish(416, Boolean(range))
  }

  const encoding = upstream.headers.get('content-encoding')
  if (upstream.status !== 200 && upstream.status !== 206) return finish(upstream.status === 404 ? 404 : 502)
  if (!upstream.body || (encoding && encoding.toLowerCase() !== 'identity')) return finish(502, true)
  const value = upstream.headers.get('content-length')
  const length = value && /^[0-9]+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null
  let status = upstream.status
  if (status === 206) {
    const match = /^bytes ([0-9]+)-([0-9]+)\/([0-9]+)$/.exec(contentRange ?? '')
    if (!range || !match) return finish(502, true)
    const [start, end, size] = match.slice(1).map(Number)
    if (![start, end, size].every(Number.isSafeInteger)) return finish(502, true)
    const expected = parseAudioRangeHeader(range, size)
    if (!expected || 'invalid' in expected || start !== expected.start || end !== expected.end ||
        (value !== null && length !== end - start + 1)) return finish(502, true)
    out.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
    out.set('Content-Length', String(end - start + 1))
  } else if (range) {
    // COS can return 200 for the whole-object bytes=0- request. Keep legacy browser 206 framing.
    if (contentRange || length === null || length === 0) return finish(502, true)
    const expected = parseAudioRangeHeader(range, length)
    if (!expected || 'invalid' in expected || expected.start !== 0 || expected.end !== length - 1) return finish(502, true)
    status = 206
    out.set('Content-Range', 'bytes 0-' + (length - 1) + '/' + length)
    out.set('Content-Length', String(length))
  } else {
    if (contentRange || length === null) return finish(502, true)
    out.set('Content-Length', String(length))
  }
  for (const header of ['Content-Type', 'ETag', 'Last-Modified']) {
    const item = upstream.headers.get(header)
    if (item) out.set(header, item)
  }
  return new Response(upstream.body, { status, headers: out })
}

export function streamAuthorizedGuessSongAudioGet(request: Request, key: string, getLegacyResponse: () => Promise<Response>) {
  return streamGuessSongStorageGet(request, () => createGuessSongSignedUrl(key, 60), fetch, getLegacyResponse)
}
