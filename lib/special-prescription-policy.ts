import { getBeijingDateKey } from '@/lib/beijing-time'
import { DAILY_PRESCRIPTION_REWARD_WEIGHTS, DAILY_PRESCRIPTION_REWARD_WEIGHT_TOTAL } from '@/lib/daily-prescription-reward'

export type SongMode = 'DEFAULT' | 'SINGLE' | 'POOL'
export type FeeMode = 'DEFAULT' | 'FIXED' | 'RANGE'
export type SpecialPrescriptionConfig = {
  dateKey: string
  name: string
  enabled: boolean
  songMode: SongMode
  songIds: string[]
  lyricTitleKeys?: string[] | null
  feeMode: FeeMode
  minimum: number | null
  maximum: number | null
}

export const normalizeLyricTitleKey = (title: string) => title.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()

export const specialPrescriptionTitleWritesEnabled = (env = process.env) => env.DAILY_PRESCRIPTION_LYRIC_TITLE_WRITES === '1'

export const SPECIAL_PRESCRIPTION_MAX_FEE = 1_000_000

export class SpecialPrescriptionError extends Error {
  constructor(readonly code: string, readonly status = 400) {
    super(code)
  }
}

export function validateSpecialDate(input: unknown): string {
  if (typeof input !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(input)) throw new SpecialPrescriptionError('INVALID_DATE')
  const date = new Date(input + 'T00:00:00+08:00')
  if (Number.isNaN(date.getTime()) || getBeijingDateKey(date) !== input) throw new SpecialPrescriptionError('INVALID_DATE')
  return input
}

export function parseSpecialPrescription(input: unknown): SpecialPrescriptionConfig {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new SpecialPrescriptionError('INVALID_CONFIG')
  const obj = input as Record<string, unknown>
  const dateKey = validateSpecialDate(obj.dateKey)
  if (typeof obj.name !== 'string' || !obj.name.trim() || obj.name.trim().length > 120) throw new SpecialPrescriptionError('INVALID_NAME')
  if (typeof obj.enabled !== 'boolean') throw new SpecialPrescriptionError('INVALID_ENABLED')
  const songMode = obj.songMode
  if (songMode !== 'DEFAULT' && songMode !== 'SINGLE' && songMode !== 'POOL') throw new SpecialPrescriptionError('INVALID_SONG_MODE')
  const songIds: string[] = []
  let lyricTitleKeys: string[] | null | undefined = obj.lyricTitleKeys === null ? null : undefined
  if (songMode !== 'DEFAULT' && obj.lyricTitleKeys != null) {
    if (!Array.isArray(obj.lyricTitleKeys)) throw new SpecialPrescriptionError('INVALID_LYRIC_TITLES')
    lyricTitleKeys = obj.lyricTitleKeys.map((value: unknown) => {
      if (typeof value !== 'string' || value.length > 191 || !normalizeLyricTitleKey(value)) throw new SpecialPrescriptionError('INVALID_LYRIC_TITLES')
      return normalizeLyricTitleKey(value)
    })
    if (new Set(lyricTitleKeys).size !== lyricTitleKeys.length) throw new SpecialPrescriptionError('DUPLICATE_SONG')
    if (songMode === 'SINGLE' ? lyricTitleKeys.length !== 1 : lyricTitleKeys.length < 2) throw new SpecialPrescriptionError('INVALID_SONG_COUNT')
  } else if (songMode !== 'DEFAULT') {
    if (!Array.isArray(obj.songIds)) throw new SpecialPrescriptionError('INVALID_SONGS')
    for (const value of obj.songIds) {
      if (typeof value !== 'string' || !value || value.length > 191 || value !== value.trim()) throw new SpecialPrescriptionError('INVALID_SONGS')
      songIds.push(value)
    }
    if (new Set(songIds).size !== songIds.length) throw new SpecialPrescriptionError('DUPLICATE_SONG')
    if (songMode === 'SINGLE' ? songIds.length !== 1 : songIds.length < 2) throw new SpecialPrescriptionError('INVALID_SONG_COUNT')
  }
  const feeMode = obj.feeMode
  if (feeMode !== 'DEFAULT' && feeMode !== 'FIXED' && feeMode !== 'RANGE') throw new SpecialPrescriptionError('INVALID_FEE_MODE')
  const fee = (value: unknown) => {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > SPECIAL_PRESCRIPTION_MAX_FEE) {
      throw new SpecialPrescriptionError('INVALID_FEE_AMOUNT')
    }
    return value
  }
  const minimum = feeMode === 'DEFAULT' ? null : fee(obj.minimum)
  const maximum = feeMode === 'RANGE' ? fee(obj.maximum) : minimum
  if (minimum !== null && maximum !== null && minimum > maximum) throw new SpecialPrescriptionError('INVALID_FEE_RANGE')
  return { dateKey, name: obj.name.trim(), enabled: obj.enabled, songMode, songIds, feeMode, minimum, maximum, ...(lyricTitleKeys !== undefined ? { lyricTitleKeys } : {}) }
}

export function pickSpecialSongId(songIds: readonly string[], random: (max: number) => number): string {
  if (!songIds.length) throw new SpecialPrescriptionError('SONG_POOL_NOT_AVAILABLE', 503)
  return songIds.length === 1 ? songIds[0] : songIds[random(songIds.length)]
}

export function pickSpecialFee(config: Pick<SpecialPrescriptionConfig, 'feeMode' | 'minimum' | 'maximum'>, normal: () => number, random: (max: number) => number) {
  if (config.feeMode === 'DEFAULT') return normal()
  const { minimum, maximum } = config
  if (minimum === null || maximum === null || minimum < 1 || maximum < minimum || maximum > SPECIAL_PRESCRIPTION_MAX_FEE) {
    throw new SpecialPrescriptionError('INVALID_SAVED_FEE', 503)
  }
  return minimum === maximum ? minimum : minimum + random(maximum - minimum + 1)
}

export function estimateSpecialCost(config: Pick<SpecialPrescriptionConfig, 'feeMode' | 'minimum' | 'maximum'>, count: number) {
  const min = config.minimum ?? DAILY_PRESCRIPTION_REWARD_WEIGHTS[0].reward
  const max = config.maximum ?? DAILY_PRESCRIPTION_REWARD_WEIGHTS[DAILY_PRESCRIPTION_REWARD_WEIGHTS.length - 1].reward
  const average = config.feeMode === 'DEFAULT'
    ? DAILY_PRESCRIPTION_REWARD_WEIGHTS.reduce((s, row) => s + row.reward * row.weight, 0) / DAILY_PRESCRIPTION_REWARD_WEIGHT_TOTAL
    : (min + max) / 2
  return { expected: Math.round(count * average), min: count * min, max: count * max }
}
