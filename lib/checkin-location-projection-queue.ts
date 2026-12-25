/** Bounded process-local reservation for optional coarse location attribution.
 * Reserve before the business mutation (only when there is a message).
 * No raw IP or Request is stored durably and committed work is not displaced
 * by a subsequent reservation. The job preserves the existing optional
 * lookup/failure semantics when the provider itself fails.
 */
type Job={execute:()=>Promise<unknown>;resolve:()=>void;reject:(error:unknown)=>void}
export function createReservedProjectionQueue(maxOutstanding:number,maxActive:number){
  if(!Number.isSafeInteger(maxOutstanding)||!Number.isSafeInteger(maxActive)||maxActive<1||maxOutstanding<maxActive)throw new RangeError('Invalid projection capacity')
  let reserved=0,active=0
  const jobs:Job[]=[]
  function pump(){
    while(active<maxActive&&jobs.length){
      const job=jobs.shift()!
      active++
      void Promise.resolve().then(job.execute).then(job.resolve,job.reject).finally(()=>{
        active--;reserved--;pump()
      })
    }
  }
  function reserve(){
    if(reserved>=maxOutstanding)return null
    reserved++
    let state:'RESERVED'|'SUBMITTED'|'CANCELLED'='RESERVED'
    return {
      cancel(){
        if(state!=='RESERVED')return
        state='CANCELLED';reserved--
      },
      submit(execute:()=>Promise<unknown>){
        if(state!=='RESERVED')throw Error('PROJECTION_NOT_RESERVED')
        state='SUBMITTED'
        return new Promise<void>((resolve,reject)=>{jobs.push({execute,resolve,reject});pump()})
      },
    }
  }
  return {reserve,snapshot:()=>({reserved,active,waiting:jobs.length})}
}
const key=Symbol.for('ecfc.checkin-location-projection-v1')
const root=globalThis as typeof globalThis&{[key]?:ReturnType<typeof createReservedProjectionQueue>}
export const checkInLocationProjectionQueue=root[key]??=createReservedProjectionQueue(48,2)
