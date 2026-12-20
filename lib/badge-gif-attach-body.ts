// A Node/Next POST can wrap the incoming message in a stream even when it
// contains zero bytes. Reject actual payloads, not the stream wrapper itself.
export async function isEmptyBadgeGifAttachBody(request: Request): Promise<boolean> {
  const length = request.headers.get('content-length')
  if (length !== null && length !== '0') return false
  if (!request.body) return true
  const reader = request.body.getReader()
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) return true
      if (chunk.value.byteLength !== 0) {
        void reader.cancel().catch(() => {})
        return false
      }
    }
  } catch {
    return false
  } finally {
    reader.releaseLock()
  }
}
