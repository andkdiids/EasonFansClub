export type ShunEscrowSnapshot = { available: number; held: number; total: number }

export function shunEscrowSnapshot(available: number, held: number): ShunEscrowSnapshot {
  if (!Number.isSafeInteger(available) || available < 0 || !Number.isSafeInteger(held) || held < 0
    || !Number.isSafeInteger(available + held)) throw new RangeError('INVALID_SHUN_ESCROW_SNAPSHOT')
  return { available, held, total: available + held }
}

export function shunEscrowMovement(before: ShunEscrowSnapshot,
  kind: 'HOLD' | 'RELEASE' | 'SETTLE', amount: number, delta = 0) {
  if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(delta) || delta < -amount
    || (kind !== 'SETTLE' && delta !== 0)) throw new RangeError('INVALID_SHUN_ESCROW_MOVEMENT')
  const after = kind === 'HOLD' ? shunEscrowSnapshot(before.available - amount, before.held + amount)
    : shunEscrowSnapshot(before.available + amount + delta, before.held - amount)
  if (after.total - before.total !== delta) throw new RangeError('SHUN_ESCROW_NOT_CONSERVED')
  return { kind, amount, delta, before, after }
}
