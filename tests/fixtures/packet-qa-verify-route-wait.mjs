import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { routeWaitStages } from '../../lib/qa-route-wait.mjs'

const exactly = (value, keys) => value && typeof value === 'object' && Object.keys(value).length === keys.length &&
  keys.every(key=>Object.hasOwn(value,key))
const validMs = value => Number.isFinite(value) && value >= 0 && value <= 60000
export function validCoverage(value) {
  if (!exactly(value,['schema','overflow','records']) || value.schema !== 1 || value.overflow !== false ||
      !Array.isArray(value.records) || value.records.length !== 2) return false
  const seen = new Set()
  for (const row of value.records) {
    if (!exactly(row,['route','startEpochMs','totalMs','stageMs']) || !Object.hasOwn(routeWaitStages,row.route) || seen.has(row.route) ||
        !Number.isSafeInteger(row.startEpochMs) || row.startEpochMs <= 0 || !validMs(row.totalMs) || row.totalMs === 0 ||
        !Array.isArray(row.stageMs) || row.stageMs.length !== routeWaitStages[row.route].length || !row.stageMs.every(validMs) ||
        Math.abs(row.stageMs.reduce((a,b)=>a+b,0)-row.totalMs) > 0.00001) return false
    seen.add(row.route)
  }
  return true
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let valid = false
  let reason = 'coverage-mismatch'
  try { valid = validCoverage(JSON.parse(readFileSync(process.argv[2], 'utf8'))) }
  catch (error) { reason = error?.code === 'ENOENT' ? 'artifact-not-written' : 'artifact-unreadable' }
  console.log(JSON.stringify({phase:'qa-route-wait-preflight',status:valid?'observed':'unsupported',
    reason:valid?null:reason, routes:valid?Object.fromEntries(Object.entries(routeWaitStages).map(([route,stages])=>[route,stages.length])):null}))
  if (!valid) process.exitCode=1
}
