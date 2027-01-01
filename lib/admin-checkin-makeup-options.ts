/** Shared, browser-safe admin makeup range options. No business or database dependencies. */
export const ADMIN_MAKEUP_DEFAULT_RANGE_DAYS = 90
export const ADMIN_MAKEUP_RANGE_OPTIONS = [30, 90, 180] as const

export type AdminMakeupRangeDays = (typeof ADMIN_MAKEUP_RANGE_OPTIONS)[number]
