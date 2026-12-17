import { writeFileSync, renameSync } from 'node:fs'
import { resolve } from 'node:path'

const key = Symbol.for('ecfc.disposable.qa-route-wait')

export function appWaitFile(env, platform) {
  const url = 'mysql://root:packet-hosted-disposable@127.0.0.1:3306/redemption_packet_load_qa'
  if (platform !== 'linux' || env.PACKET_LOAD_QA_APP_WAIT !== '1' || env.PACKET_LOAD_QA_PROFILE !== 'app-wait-preflight' ||
      env.PACKET_LOAD_QA_PHASE_ROLE !== 'web' || env.PACKET_LOAD_QA_ACK !== 'disposable-local-database' ||
      env.PACKET_LOAD_QA_DATABASE_URL !== url || env.DATABASE_URL !== url+'?connection_limit=8&pool_timeout=2' ||
      !env.RUNNER_TEMP?.startsWith('/')) return null
  const file = resolve(env.RUNNER_TEMP, 'packet-qa-phase-samples/split-app-wait.json')
  return env.PACKET_LOAD_QA_APP_WAIT_FILE === file ? file : null
}

const file = appWaitFile(process.env, process.platform)
if (file) {
  const records = []
  let overflow = false
  globalThis[key] = ({route, startEpochMs, totalMs, stageMs}) => {
    if (records.length === 8) { overflow = true; return }
    records.push({route,startEpochMs,totalMs,stageMs})
  }
  process.once('SIGUSR2', () => {
    try {
      writeFileSync(file+'.tmp', JSON.stringify({ schema: 1, overflow, records }), { mode: 0o600 })
      renameSync(file+'.tmp', file)
    } catch {
      // No path, stack or data in stderr. Wrapper reports missing output.
    }
  })
}
