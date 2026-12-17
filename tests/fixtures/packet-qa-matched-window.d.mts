export const matchedWaveCount: number
export const matchedProbeSlots: readonly number[]
export function selectMatchedProbeSlots<Row extends { slot?: number; startedAt: number; valid?: boolean; status: number }>(
  rows: readonly Row[],
  firstDispatchedAt?: number,
  lastReturnedAt?: number,
): Row[]
