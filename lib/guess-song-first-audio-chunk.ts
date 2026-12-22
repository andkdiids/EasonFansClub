export type GuessSongFirstAudioTiming = {
  firstChunkMs: number
  receiptMs: number
}

/**
 * Mark a successful private media delivery once, just before the first actual
 * payload chunk is released. Headers, failed transfers, and empty bodies do not
 * constitute a delivery. Keep the upstream reader demand-driven.
 */
export function guardGuessSongFirstAudioChunk(
  upstream: Response,
  claim: () => Promise<boolean>,
  onDelivered?: (timing: GuessSongFirstAudioTiming) => void,
  onRecovered?: (evidence: { pendingReadStartedAt: Date; payloadResumedAt: Date }) => Promise<unknown>,
) {
  if (!upstream.body || (upstream.status !== 200 && upstream.status !== 206)) return upstream
  const startedAt = onDelivered ? performance.now() : 0
  const reader = upstream.body.getReader()
  let authorized = false
  let stopped = false
  async function cancel() {
    stopped = true
    await reader.cancel().catch(() => undefined)
  }
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (!stopped) {
          const pending = authorized && onRecovered ? { wall: new Date(), monotonic: performance.now() } : null
          const { done, value } = await reader.read()
          if (stopped) return
          if (done) {
            controller.close()
            return
          }
          if (!value?.byteLength) continue
          if (!authorized) {
            const receivedAt = onDelivered ? performance.now() : 0
            const allowed = await claim()
            if (stopped) return
            if (!allowed) throw new Error('AUDIO_DELIVERY_NO_LONGER_AUTHORIZED')
            authorized = true
            if (onDelivered) {
              // Telemetry must not affect an otherwise authorized stream.
              try {
                onDelivered({ firstChunkMs: Math.round(receivedAt - startedAt), receiptMs: Math.round(performance.now() - receivedAt) })
              } catch { /* optional diagnostics */ }
            }
          }
          if (pending && onRecovered && performance.now() - pending.monotonic >= 500) {
            try { await onRecovered({ pendingReadStartedAt: pending.wall, payloadResumedAt: new Date() }) }
            catch { /* Recovery bookkeeping does not interrupt audio. */ }
            if (stopped) return
          }
          controller.enqueue(value)
          return
        }
      } catch (error) {
        if (stopped) return
        controller.error(error)
        await cancel()
      }
    },
    cancel,
  }, { highWaterMark: 0 })
  return new Response(stream, { status: upstream.status, statusText: upstream.statusText, headers: upstream.headers })
}
