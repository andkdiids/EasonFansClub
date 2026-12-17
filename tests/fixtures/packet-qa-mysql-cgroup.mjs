import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { posix as path } from 'node:path'

const fixture='mysql://root:packet-hosted-disposable@127.0.0.1:3306/redemption_packet_load_qa'
const image='mirror.gcr.io/library/mysql@sha256:7dcddc01f13bab2f15cde676d44d01f61fc9f99fe7785e86196dfc07d358ae2b'
const metrics=['usage_usec','user_usec','system_usec','nr_periods','nr_throttled','throttled_usec']
const root='/sys/fs/cgroup'
const int=s=>/^\d+$/.test(String(s))&&Number.isSafeInteger(Number(s))?Number(s):null
const readFile=p=>readFileSync(p,'utf8')
const unavailable=reason=>({status:'unsupported',reason})
const args=['inspect','--type','container','--format','{"id":{{json .Id}},"image":{{json .Config.Image}},"pid":{{json .State.Pid}},"running":{{json .State.Running}},"ports":{{json (index .NetworkSettings.Ports "3306/tcp")}}}']
const inspectDefault=id=>JSON.parse(execFileSync('docker',[...args,id],{encoding:'utf8',timeout:2500,maxBuffer:4096}))

export function approvedContainer(row,id) {
  return /^[0-9a-f]{64}$/.test(id) && row?.id===id && row.image===image &&
    row.running===true && Number.isSafeInteger(row.pid) && row.pid>1 &&
    Array.isArray(row.ports)&&row.ports.length===1&&row.ports[0]?.HostIp==='127.0.0.1'&&row.ports[0]?.HostPort==='3306'
}
export function parseCpuStat(raw) {
  const values=Object.fromEntries(raw.trim().split(/\n/).map(line=>line.trim().split(/\s+/)))
  if (!metrics.every(key=>int(values[key])!==null)) return null
  return Object.fromEntries(metrics.map(key=>[key,int(values[key])]))
}
function parseQuota(raw) {
  const [quota,period,extra]=raw.trim().split(/\s+/)
  const p=int(period), q=quota==='max'?null:int(quota)
  if (extra || !p || (q===null&&quota!=='max') || q===0) return null
  return {quotaMicros:q,periodMicros:p}
}
function unified(raw) {
  const paths=raw.split(/\r?\n/).filter(line=>line.startsWith('0::'))
  const tail=paths[0]?.slice(3)
  if (paths.length!==1 || !tail?.startsWith('/') || tail==='/' || path.normalize(tail)!==tail || /[^a-zA-Z0-9_.:/-]/.test(tail)) return null
  return tail
}
const startClock=stat=>int(stat.slice(stat.lastIndexOf(')')+2).split(/\s+/)[19])

// Validate ownership once, then use /proc and cgroup reads only, no DB calls.
export function createMysqlCpuReader({env,platform=process.platform,inspect=inspectDefault,read=readFile,resolve=realpathSync,now=Date.now}) {
  if (platform!=='linux' || !(env.PACKET_LOAD_QA_PROFILE==='cpu-preflight' ||
      (env.PACKET_LOAD_QA_PROFILE==='matched10' && env.PACKET_LOAD_QA_CPU_WINDOWS==='1' && ['8080','8081'].includes(env.PACKET_LOAD_QA_REAL_EDGE_PORT))) ||
      env.PACKET_LOAD_QA_ACK!=='disposable-local-database' || env.PACKET_LOAD_QA_DATABASE_URL!==fixture) return ()=>unavailable('disabled')
  const id=env.PACKET_LOAD_QA_MYSQL_CONTAINER??''
  if (!/^[0-9a-f]{64}$/.test(id)) return ()=>unavailable('unverified-container')
  try {
    const info=inspect(id)
    if (!approvedContainer(info,id)) return ()=>unavailable('unverified-container')
    const proc='/proc/'+info.pid
    const token=startClock(read(proc+'/stat')), suffix=unified(read(proc+'/cgroup'))
    if (token===null || suffix===null) return ()=>unavailable('unsupported-cgroup-v2')
    const group=resolve(root+suffix), prefix=resolve(root)
    if (group===prefix || !group.startsWith(prefix+'/')) return ()=>unavailable('unsafe-cgroup-path')
    const sample=()=>{
      try {
        if (startClock(read(proc+'/stat'))!==token || unified(read(proc+'/cgroup'))!==suffix) return unavailable('process-replaced')
        const stat=parseCpuStat(read(group+'/cpu.stat')), quota=parseQuota(read(group+'/cpu.max'))
        if (!stat || !quota) return unavailable('invalid-cpu-counters')
        let effectiveCores=Infinity, ancestor=group
        // Every non-root delegated v2 CPU cgroup must expose its own cpu.max.
        for(let n=0;ancestor!==prefix;n++,ancestor=path.dirname(ancestor)) {
          if(n>=32 || !ancestor.startsWith(prefix+'/'))return unavailable('unsafe-cgroup-path')
          const parsed=parseQuota(read(ancestor+'/cpu.max'))
          if (!parsed) return unavailable('invalid-cpu-quota')
          if (parsed.quotaMicros!==null) effectiveCores=Math.min(effectiveCores,parsed.quotaMicros/parsed.periodMicros)
        }
        return {status:'observed',epochMs:now(),...stat,...quota,effectiveCores:Number.isFinite(effectiveCores)?effectiveCores:null}
      } catch { return unavailable('unreadable-cgroup') }
    }
    return sample
  } catch { return ()=>unavailable('unverified-container') }
}
export function mysqlCpuDelta(before,after) {
  if (before.status!=='observed' || after.status!=='observed') return unavailable(before.status!=='observed'?before.reason:after.reason)
  if (after.epochMs<=before.epochMs || !metrics.every(key=>after[key]>=before[key]) ||
      before.quotaMicros!==after.quotaMicros||before.periodMicros!==after.periodMicros||before.effectiveCores!==after.effectiveCores) return unavailable('counter-reset-or-quota-change')
  // Explicit allowlist: no cgroup path, container ID, DSN or process ID in artifacts.
  return {status:'observed',durationMs:after.epochMs-before.epochMs,quotaMicros:after.quotaMicros,periodMicros:after.periodMicros,
    effectiveCores:after.effectiveCores,...Object.fromEntries(metrics.map(key=>[key,after[key]-before[key]]))}
}
