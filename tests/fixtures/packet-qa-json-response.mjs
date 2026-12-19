// QA transport classifier. Never log a token, request header, body, or redirect target.
export async function qaJsonResponse(send) {
  const started = performance.now()
  const elapsed = () => Math.round((performance.now() - started) * 10) / 10
  let response
  try {
    response = await send()
  } catch (error) {
    const code = String(error?.cause?.code || error?.name || 'UNKNOWN').slice(0, 40)
    return { ms: elapsed(), status: 0, retry: null, admission: null, json: { code }, issue: 'transport_no_response' }
  }
  const meta = { status: response.status, retry: response.headers.get('retry-after'), admission: response.headers.get('x-qa-admission') }
  const fail = issue => ({ ...meta, ms: elapsed(), json: { code: issue }, issue })
  if (response.headers.has('location') || response.status >= 300 && response.status < 400) return fail('http_redirect')
  if (!/^application\/json(?:\s*;|\s*$)/i.test(response.headers.get('content-type') || '')) return fail('http_non_json')
  let json
  try {
    json = await response.json()
  } catch (error) {
    return fail(error?.name === 'SyntaxError' ? 'http_invalid_json' : 'http_body_read_failed')
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return fail('http_invalid_shape')
  return { ...meta, ms: elapsed(), json, issue: null }
}
