'use client'

import { useRef } from 'react'

export function useClinicSubmission() {
  const active = useRef<{ payload: string; key: string } | null>(null)
  return {
    headersFor(payload: string) {
      if (active.current?.payload !== payload) {
        const random = crypto.getRandomValues(new Uint8Array(16))
        const key = Array.from(random, byte => byte.toString(16).padStart(2, '0')).join('')
        active.current = { payload, key }
      }
      return { 'Content-Type': 'application/json', 'Idempotency-Key': active.current.key }
    },
    clear() { active.current = null },
  }
}
