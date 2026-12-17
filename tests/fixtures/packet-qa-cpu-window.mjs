import process from 'node:process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { createMysqlCpuReader, mysqlCpuDelta } from './packet-qa-mysql-cgroup.mjs'

const resources = ['cpu', 'memory', 'io']
const phases = ['some', 'full']
const readDefault = path => readFileSync(path, 'utf8')
const missing = reason => ({ status: 'unsupported', reason })

function psiTotals(raw) {
  const result = {}
  for (const line of raw.split('\n')) {
    const key = line.split(' ')[0]
    const digits = line.match(/(?:^|\s)total=(\d+)(?=\s|$)/)?.[1]
    if (phases.includes(key) && digits !== undefined && Number.isSafeInteger(Number(digits))) result[key] = Number(digits)
  }
  return result
}
export function createCpuIntervalSampler({readMysql, readPsi=readDefault, now=Date.now}) {
  let previous, invalidMysql=false
  return () => {
    const mysql = invalidMysql ? missing('series-invalidated') : readMysql()
    const psi = Object.fromEntries(resources.map(resource => {
      try { return [resource, psiTotals(readPsi('/proc/pressure/'+resource))] }
      catch { return [resource, {}] }
    }))
    const current = { mysql, psi, epochMs: now() }
    const before = previous
    previous = current
    if (!before) {
      invalidMysql = mysql.status !== 'observed'
      return { phase: 'qa-cpu-window-start', epochMs: current.epochMs, mysql: mysql.status === 'observed' ? {status:'observed'} : mysql }
    }
    const mysqlDelta = mysqlCpuDelta(before.mysql, mysql)
    invalidMysql ||= mysqlDelta.status !== 'observed'
    return { phase: 'qa-cpu-interval', startEpochMs: before.epochMs, endEpochMs: current.epochMs,
      mysqlStartEpochMs: before.mysql.status === 'observed' ? before.mysql.epochMs : null,
      mysqlEndEpochMs: mysql.status === 'observed' ? mysql.epochMs : null,
      mysql: mysqlDelta,
      hostPsiTotalDeltaUsec: Object.fromEntries(resources.map(resource => [resource, Object.fromEntries(phases.map(key => {
        const a=before.psi[resource][key], b=psi[resource][key]
        return [key, a !== undefined && b !== undefined && b >= a && current.epochMs > before.epochMs ? b-a : null]
      }))])) }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.platform !== 'linux' || process.env.PACKET_LOAD_QA_CPU_WINDOWS !== '1' ||
      process.env.PACKET_LOAD_QA_PROFILE !== 'matched10' || process.env.PACKET_LOAD_QA_ACK !== 'disposable-local-database' ||
      process.env.PACKET_LOAD_QA_DATABASE_URL !== 'mysql://root:packet-hosted-disposable@127.0.0.1:3306/redemption_packet_load_qa' ||
      !['8080','8081'].includes(process.env.PACKET_LOAD_QA_REAL_EDGE_PORT)) process.exit(78)
  const sample = createCpuIntervalSampler({readMysql:createMysqlCpuReader({env:process.env})})
  let count=0
  const emit=()=>console.log(JSON.stringify(sample()))
  emit()
  const timer=setInterval(()=>{
    emit()
    if (++count >= 2250) clearInterval(timer)
  },275)
  process.once('SIGTERM',()=>clearInterval(timer))
}
