import type { PrismaClient } from '@prisma/client'
type Counts = Record<string,number>
type Probe = () => Promise<unknown>
export function safeCoverage(options: { env: NodeJS.ProcessEnv; db: Pick<PrismaClient,'$queryRaw'> }): Promise<Counts|null>
export function verifyCoverage(options: { snapshot: () => Promise<Counts|null>; preparedRead: () => Promise<number|null>; notificationRead: Probe; forumRead: Probe }): Promise<{ covered: boolean; phase: string; preparedCovered: boolean; quiet: boolean }>
export function directHistoryControl(options: { env: NodeJS.ProcessEnv; db: Pick<PrismaClient,'$transaction'> }): Promise<number|null>
