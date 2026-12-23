import { createHmac, timingSafeEqual } from 'node:crypto'

export const FRAME_EFFECT_PNG_KEY = /^avatar-frame-effect-png\/\d{4}-\d{2}\/[a-f0-9-]{36}\.png$/

export type FrameEffectPngReceipt = { owner: string; key: string; width: number; height: number }

const ttlMs = 24 * 60 * 60 * 1000

function signature(encoded: string) {
  const secret = process.env.JWT_SECRET?.trim()
  if (!secret || secret.length < 32 || secret === 'dev-secret-change-before-production') return null
  return createHmac('sha256', secret).update('avatar-frame-effect-png:v1:').update(encoded).digest()
}

export function issueFrameEffectPngReceipt(value: FrameEffectPngReceipt, now = Date.now()) {
  const encoded = Buffer.from(JSON.stringify({ ...value, expires: now + ttlMs })).toString('base64url')
  const signed = signature(encoded)
  return signed ? `${encoded}.${signed.toString('base64url')}` : null
}

export function verifyFrameEffectPngReceipt(token: unknown, expected: FrameEffectPngReceipt, now = Date.now()) {
  if (typeof token !== 'string' || token.length > 1024 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return false
  const [encoded, mac] = token.split('.')
  const wanted = signature(encoded)
  const given = Buffer.from(mac, 'base64url')
  if (!wanted || given.length !== wanted.length || !timingSafeEqual(wanted, given)) return false
  try {
    const p = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
    return p.owner === expected.owner && p.key === expected.key && FRAME_EFFECT_PNG_KEY.test(p.key) &&
      p.width === expected.width && p.height === expected.height &&
      Number.isSafeInteger(p.expires) && p.expires > now && p.expires <= now + ttlMs
  } catch {
    return false
  }
}
