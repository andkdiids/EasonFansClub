import { readFileSync } from 'node:fs'
import { PrismaClient } from '@prisma/client'
import { parse } from 'dotenv'
import { previewFrameSalaryScheduler } from './frame-salary-scheduler-preflight'
import { frameSalaryWorkerFlagIsUnambiguouslyOff } from './frame-salary-baseline-flags'
import { initializeFrameSalaryEligibility, nextConfigurableFrameSalaryWeek, previewFrameSalaryEligibility } from '../lib/avatar-frame-creator-salary-eligibility'

const DAY = 86_400_000
const shanghaiDay = (date: Date) => new Date(date.getTime() + DAY / 3).toISOString().slice(0, 10)

async function main() {
  const [mode, expectedWeek, writerSha, policyVersion = '-', ...extra] = process.argv.slice(2)
  if (extra.length || !/^[a-f0-9]{40}$/.test(writerSha ?? '') ||
      (mode === 'preview' ? expectedWeek !== '-' : !['apply', 'scheduler-preview'].includes(mode) || !/^20\d{2}-\d{2}-\d{2}$/.test(expectedWeek ?? '')) ||
      (mode === 'scheduler-preview' ? !/^[1-9][0-9]{0,8}$/.test(policyVersion) : policyVersion !== '-')) {
    throw new Error('FRAME_SALARY_BASELINE_INVALID_ARGUMENTS')
  }
  const rawShared = readFileSync('.env', 'utf8')
  if (!frameSalaryWorkerFlagIsUnambiguouslyOff(rawShared, process.env.FRAME_CREATOR_WEEKLY_SALARY_V2)) {
    throw new Error('FRAME_SALARY_WORKER_MUST_BE_OFF')
  }
  const datasourceUrl = parse(rawShared).DATABASE_URL
  if (!datasourceUrl || new URL(datasourceUrl).protocol !== 'mysql:') throw new Error('FRAME_SALARY_DB_CONFIGURATION_INVALID')
  const db = new PrismaClient({ datasourceUrl, log: [] })
  try {
    let evidence
    if (mode === 'apply' || mode === 'scheduler-preview') {
      const boundary = new Date(expectedWeek + 'T00:00:00+08:00')
      if (!Number.isFinite(boundary.getTime()) || shanghaiDay(boundary) !== expectedWeek) {
        throw new Error('FRAME_SALARY_BASELINE_INVALID_ARGUMENTS')
      }
      if (mode === 'scheduler-preview') {
        const preflight = await previewFrameSalaryScheduler(db, boundary, Number(policyVersion))
        console.log(JSON.stringify({ mode, writerSha, ...preflight, workerFlagChanged: false, policyChanged: false, payoutsRun: false }))
        return
      }
      evidence = await initializeFrameSalaryEligibility(db, boundary)
    } else {
      evidence = await previewFrameSalaryEligibility(db)
    }
    const wave = 'firstConfigurableWeek' in evidence ? evidence.firstConfigurableWeek :
      nextConfigurableFrameSalaryWeek(evidence.coveredFrom, evidence.capturedAt)
    console.log(JSON.stringify({
      mode, writerSha, ...evidence, firstConfigurableBeijingMonday: shanghaiDay(wave),
      firstPossibleDueAt: new Date(wave.getTime() + 7 * DAY + 600_000),
      workerFlagChanged: false, policyChanged: false, payoutsRun: false,
    }))
  } finally { await db.$disconnect() }
}

main().catch(error => {
  // Do not dump driver messages, schema details, secrets, or connection strings.
  const code = error instanceof Error && /^FRAME_SALARY_[A-Z_]+$/.test(error.message) ? error.message : 'FRAME_SALARY_BASELINE_FAILED'
  console.error(code)
  process.exitCode = 1
})
