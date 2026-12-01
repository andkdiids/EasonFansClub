/** Historical operation is complete. Preserve its reports; never rebuild authority from live projections. */
import { readFileSync } from 'node:fs'
const args = new Set(process.argv.slice(2))
const apply = args.has('--apply')
if (apply) throw new Error('HISTORICAL_BACKFILL_RETIRED: completed history cannot be reapplied; use reviewed projection-only reconciliation')
const index = process.argv.indexOf('--historical-report')
if (index < 0) throw new Error('--historical-report <verified original apply-report.json> is required; no live-table union is supported')
const original = JSON.parse(readFileSync(process.argv[index + 1], 'utf8'))
console.log(JSON.stringify({mode:'READ_ONLY_HISTORICAL_EVIDENCE', databaseWrites:false, historicalReport:original,
  warning:'This is original evidence, not a new backfill or proof of current user intent.'},null,2))
