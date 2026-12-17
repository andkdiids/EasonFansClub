import { writeFileSync, renameSync } from 'node:fs'
import { resolve } from 'node:path'

const key = Symbol.for('ecfc.disposable.qa-route-wait')

export function appWaitFile(env, platform) {
  const url = 'mysql://root:packet-hosted-disposable@127.0.0.1:3306/redemption_packet_load_qa'
  if (platform !== 'linux' || env.PACKET_LOAD_QA_APP_WAIT !== '1' || !['app-wait-preflight','matched10'].includes(env.PACKET_LOAD_QA_PROFILE) ||
      env.PACKET_LOAD_QA_PHASE_ROLE !== 'web' || env.PACKET_LOAD_QA_ACK !== 'disposable-local-database' ||
      env.PACKET_LOAD_QA_DATABASE_URL !== url ||
      !env.RUNNER_TEMP?.startsWith('/')) return null
  const matched = env.PACKET_LOAD_QA_PROFILE === 'matched10'
  const mode = (env.PACKET_LOAD_QA_REAL_EDGE_PORT ?? (!matched ? '8080' : '')) === '8080' ? 'split' : env.PACKET_LOAD_QA_REAL_EDGE_PORT === '8081' ? 'baseline' : null
  if (!mode || (!matched && mode !== 'split') ||
      env.DATABASE_URL !== url+'?connection_limit='+(mode === 'split' ? '8' : '12')+'&pool_timeout=2') return null
  const file = resolve(env.RUNNER_TEMP, 'packet-qa-phase-samples', mode+'-app-wait.json')
  return env.PACKET_LOAD_QA_APP_WAIT_FILE === file ? file : null
}

const file = appWaitFile(process.env, process.platform)
if (file) {
  const matched = process.env.PACKET_LOAD_QA_PROFILE === 'matched10'
  const maxRecords = matched ? 520 : 8
  const records = []
  let overflow = false
  globalThis[key] = ({route, startEpochMs, totalMs, stageMs, wave, phase, slot}) => {
    if (matched !== Number.isInteger(wave)) return
    if (records.length === maxRecords) { overflow = true; return }
    records.push({route,startEpochMs,totalMs,stageMs,...(matched?{wave,phase,slot}:{})})
  }
  process.once('SIGUSR2', () => {
    try {
      writeFileSync(file+'.tmp', JSON.stringify({ schema: matched ? 2 : 1, overflow, records }), { mode: 0o600 })
      renameSync(file+'.tmp', file)
    } catch {
      // No path, stack or data in stderr. Wrapper reports missing output.
    }
  })
}
