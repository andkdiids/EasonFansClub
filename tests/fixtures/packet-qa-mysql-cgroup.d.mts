type Missing = { status: 'unsupported'; reason: string }
type Counters = { usage_usec: number; user_usec: number; system_usec: number; nr_periods: number; nr_throttled: number; throttled_usec: number }
type Quota = { quotaMicros: number | null; periodMicros: number; effectiveCores: number | null }
type Snapshot = Missing | ({ status: 'observed'; epochMs: number } & Counters & Quota)
export function createMysqlCpuReader(options: { env: NodeJS.ProcessEnv }): () => Snapshot
export function mysqlCpuDelta(before: Snapshot, after: Snapshot): Missing | ({ status: 'observed'; durationMs: number } & Counters & Quota)
