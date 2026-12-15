// Fixed denominator for ordinary draws. A unit is 0.0001 percentage points.
export const ANGEL_GIFT_PROBABILITY_TOTAL = 1_000_000

export function parseAngelGiftProbability(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const match = /^(\d{1,3})(?:\.(\d{1,4}))?$/.exec(value.trim())
  if (!match) return null
  const units = Number(match[1]) * 10_000 + Number((match[2] || '').padEnd(4, '0'))
  return units <= ANGEL_GIFT_PROBABILITY_TOTAL ? units : null
}

export function angelGiftProbabilityText(units: number) {
  return (units / 10_000).toFixed(4).replace(/0+$/, '').replace(/\.$/, '')
}

export function configuredAngelGiftProbability(percent: number) {
  return angelGiftProbabilityText(Math.round(percent * 10_000))
}
