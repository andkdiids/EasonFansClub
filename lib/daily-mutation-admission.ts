import { Prisma } from '@prisma/client'

/** Per-process FIFO admission for the midnight check-in and prescription
 * mutation paths. Acquire before touching mutable business state. Never
 * release an admitted operation on client abort; the DB may still commit.
 */
type Release = () => void
type Waiter = {
  resolve:(release:Release|null)=>void
  signal?:AbortSignal
  abort:()=>void
  timer?:ReturnType<typeof setTimeout>
}

export function createDailyMutationAdmission(maxActive:number,maxWaiting:number,waitMs:number) {
  if (![maxActive,maxWaiting,waitMs].every(Number.isSafeInteger)||maxActive<1||maxWaiting<0||waitMs<1) throw new RangeError('Invalid admission configuration')
  let active=0
  const waiting:Waiter[]=[]
  function remove(waiter:Waiter) {
    const index=waiting.indexOf(waiter)
    if(index<0)return false
    waiting.splice(index,1)
    if(waiter.timer)clearTimeout(waiter.timer)
    waiter.signal?.removeEventListener('abort',waiter.abort)
    return true
  }
  function permit():Release {
    active++
    let released=false
    return ()=>{
      if(released)return
      released=true
      active--
      while(waiting.length&&active<maxActive){
        const waiter=waiting[0]
        remove(waiter)
        if(waiter.signal?.aborted){waiter.resolve(null);continue}
        waiter.resolve(permit())
      }
    }
  }
  function acquire(signal?:AbortSignal):Promise<Release|null> {
    if(signal?.aborted)return Promise.resolve(null)
    if(active<maxActive&&!waiting.length)return Promise.resolve(permit())
    if(waiting.length>=maxWaiting)return Promise.resolve(null)
    return new Promise(resolve=>{
      const waiter:Waiter={resolve,signal,abort:()=>{}}
      waiter.abort=()=>{if(remove(waiter))resolve(null)}
      waiter.timer=setTimeout(waiter.abort,waitMs)
      waiting.push(waiter)
      signal?.addEventListener('abort',waiter.abort,{once:true})
      if(signal?.aborted)waiter.abort()
    })
  }
  return {acquire,snapshot:()=>({active,waiting:waiting.length})}
}

// Next's per-route bundles may import separate module instances. One global
// process-local gate bounds the combined demand, not three slots per route.
const key=Symbol.for('ecfc.daily-mutation-admission-v1')
const processGlobal=globalThis as typeof globalThis&{[key]?:ReturnType<typeof createDailyMutationAdmission>}
export const dailyMutationAdmission=processGlobal[key]??=createDailyMutationAdmission(3,24,2000)

/** Retry only Prisma's explicit write-conflict/deadlock rollback signal.
 * Never retry an ambiguous timeout, disconnect, or uniqueness violation.
 * The caller keeps the admission slot and original server-side date.
 */
export async function retryDailyTransactionConflict<T>(work:()=>Promise<T>):Promise<T>{
  for(let attempt=0;attempt<3;attempt++){
    try{return await work()}
    catch(error){
      if(!(error instanceof Prisma.PrismaClientKnownRequestError)||error.code!=='P2034'||attempt===2)throw error
      await new Promise<void>(resolve=>setTimeout(resolve,30*(attempt+1)+Math.floor(Math.random()*40)))
    }
  }
  throw new Error('DAILY_TRANSACTION_RETRY_EXHAUSTED')
}
