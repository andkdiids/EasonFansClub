import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { matchedProbeSlots, matchedWaveCount } from './packet-qa-matched-window.mjs'
import { parseQaWaitMarker, routeWaitStages } from '../../lib/qa-route-wait.mjs'

const exactly = (value, keys) => value && typeof value === 'object' && Object.keys(value).length === keys.length &&
  keys.every(key=>Object.hasOwn(value,key))
const validMs = value => Number.isFinite(value) && value >= 0 && value <= 60000
export function validCoverage(value, matched = false) {
  const expected = matched ? 2 * matchedWaveCount * matchedProbeSlots.length : 2
  const recordKeys = ['route','startEpochMs','totalMs','stageMs',...(matched?['wave','phase','slot']:[])]
  if (!exactly(value,['schema','overflow','records']) || value.schema !== (matched ? 2 : 1) || value.overflow !== false ||
      !Array.isArray(value.records) || value.records.length !== expected) return false
  const seen = new Set()
  for (const row of value.records) {
    if (!exactly(row,recordKeys) || !Object.hasOwn(routeWaitStages,row.route) ||
        !Number.isSafeInteger(row.startEpochMs) || row.startEpochMs <= 0 || !validMs(row.totalMs) || row.totalMs === 0 ||
        !Array.isArray(row.stageMs) || row.stageMs.length !== routeWaitStages[row.route].length || !row.stageMs.every(validMs) ||
        Math.abs(row.stageMs.reduce((a,b)=>a+b,0)-row.totalMs) > 0.00001) return false
    const id = matched ? [row.wave,row.phase,row.slot].join(':') : row.route
    if (matched && (!Number.isInteger(row.wave) || !Number.isInteger(row.slot) || !parseQaWaitMarker(id,row.route))) return false
    if (seen.has(id)) return false
    seen.add(id)
  }
  return true
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const matched = process.env.PACKET_LOAD_QA_PROFILE === 'matched10'
  let valid = false
  let reason = 'coverage-mismatch'
  try { valid = validCoverage(JSON.parse(readFileSync(process.argv[2], 'utf8')), matched) }
  catch (error) { reason = error?.code === 'ENOENT' ? 'artifact-not-written' : 'artifact-unreadable' }
  console.log(JSON.stringify({phase:matched?'qa-route-wait-matched':'qa-route-wait-preflight',status:valid?'observed':'unsupported',
    reason:valid?null:reason, routes:valid?Object.fromEntries(Object.entries(routeWaitStages).map(([route,stages])=>[route,stages.length])):null}))
  if (!valid) process.exitCode=1
}
