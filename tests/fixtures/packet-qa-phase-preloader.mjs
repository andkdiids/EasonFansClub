import { monitorEventLoopDelay, performance } from 'node:perf_hooks'

const expected = 'mysql://root:packet-hosted-disposable@127.0.0.1:3306/redemption_packet_load_qa'
const ack = process.env.PACKET_LOAD_QA_ACK === 'disposable-local-database'
const base = process.env.PACKET_LOAD_QA_DATABASE_URL === expected
const routed = (process.env.DATABASE_URL ?? '').split('?')[0] === expected
const role = process.env.PACKET_LOAD_QA_PHASE_ROLE
if (ack && base && routed && process.env.PACKET_LOAD_QA_PHASES === '1' && ['web', 'packet'].includes(role)) {
  const hist = monitorEventLoopDelay({ resolution: 5 })
  hist.enable()
  let elu = performance.eventLoopUtilization()
  let cpu = process.cpuUsage()
  let epoch = Date.now()
  setInterval(() => {
    const now = Date.now()
    const current = performance.eventLoopUtilization()
    const active = performance.eventLoopUtilization(current, elu)
    const used = process.cpuUsage(cpu)
    process.stdout.write(JSON.stringify({ phase:'qa-process-window', role, startMs:epoch, endMs:now, count:hist.count,
      loopP95Ms:hist.count > 0 ? hist.percentile(95) / 1e6 : null,
      loopP99Ms:hist.count > 0 ? hist.percentile(99) / 1e6 : null,
      eventLoopUtilization:active.utilization, cpuMicros:used.user+used.system })+'\n')
    hist.reset(); elu=current; cpu=process.cpuUsage(); epoch=now
  }, 300).unref()
}
