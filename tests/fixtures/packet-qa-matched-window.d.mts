export const matchedWaveCount: number
export const matchedProbeSlots: readonly number[]
export function selectMatchedProbeSlots<Row extends { slot?: number; startedAt: number; valid?: boolean; status: number }>(
  rows: readonly Row[],
  firstDispatchedAt?: number,
  lastReturnedAt?: number,
): Row[]

export function launchProbeSlots<T>(options: {
  count: number; gapMs: number; phase: number; now?: () => number
  sleep: (ms: number) => Promise<unknown>; request: (slot: number, due: number) => Promise<T>
}): Promise<T[]>
