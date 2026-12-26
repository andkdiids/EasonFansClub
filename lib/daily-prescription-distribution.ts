import { prisma } from '@/lib/prisma'
import { getBeijingDateKey } from '@/lib/beijing-time'

export type DistributionCounts = {
  totalDraws:number
  low:number
  middle:number
  high:number
  outside:number
}
export type DailyPrescriptionDistribution = {
  dateKey:string
  asOf:string
  total:number
  unverified:number
  ranges:Array<{min:number;max:number;count:number;percentTenths:number}>
  outside:{count:number;percentTenths:number}
}

type Row={totalDraws:bigint;low:bigint;middle:bigint;high:bigint;outside:bigint}
export async function readDailyPrescriptionDistributionCounts(dateKey:string,db:Pick<typeof prisma,'$queryRaw'>=prisma):Promise<DistributionCounts>{
  // One indexed Beijing-day read. One draw/user/day and one linked ledger
  // row/draw are schema constraints. Do not count nominal/unmatched awards
  // or weekly milestones, and never select user identifiers into the response.
  const [row]=await db.$queryRaw<Row[]>`
    SELECT /*+ MAX_EXECUTION_TIME(2000) */ COUNT(*) AS totalDraws,
      COUNT(CASE WHEN confirmed AND points BETWEEN 7 AND 13 THEN 1 END) AS low,
      COUNT(CASE WHEN confirmed AND points BETWEEN 14 AND 20 THEN 1 END) AS middle,
      COUNT(CASE WHEN confirmed AND points BETWEEN 21 AND 27 THEN 1 END) AS high,
      COUNT(CASE WHEN confirmed AND (points < 7 OR points > 27) THEN 1 END) AS outside
    FROM (
      SELECT d.points, (p.dailyDrawId IS NOT NULL AND p.userId=d.userId
        AND p.action='ENTERTAINMENT_DAILY_DRAW' AND p.points=d.points
        AND p.points>0 AND p.after-p.before=p.points) AS confirmed
      FROM EntertainmentDailyDraw d LEFT JOIN PointLog p ON p.dailyDrawId=d.id
      WHERE d.dateKey=${dateKey}
    ) daily
  `
  if(!row)throw new Error('PRESCRIPTION_DISTRIBUTION_UNAVAILABLE')
  return {totalDraws:Number(row.totalDraws),low:Number(row.low),middle:Number(row.middle),high:Number(row.high),outside:Number(row.outside)}
}

export function summarizeDailyPrescriptionDistribution(dateKey:string,asOf:Date,counts:DistributionCounts):DailyPrescriptionDistribution{
  const values=[counts.low,counts.middle,counts.high,counts.outside]
  if(![counts.totalDraws,...values].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=1_000_000_000))throw new Error('INVALID_PRESCRIPTION_DISTRIBUTION')
  const total=values.reduce((sum,count)=>sum+count,0)
  if(total>counts.totalDraws)throw new Error('INVALID_PRESCRIPTION_DISTRIBUTION')
  // Largest remainder in tenths of a percent; nonempty results sum to 100.0%.
  const percentTenths=values.map(count=>total?Math.floor(count*1000/total):0)
  if(total){
    const ranked=values.map((count,i)=>({i,remainder:count*1000%total})).sort((a,b)=>b.remainder-a.remainder||a.i-b.i)
    let remainder=1000-percentTenths.reduce((sum,value)=>sum+value,0)
    for(const {i} of ranked){if(remainder<=0)break;percentTenths[i]++;remainder--}
  }
  return {
    dateKey,asOf:asOf.toISOString(),total,unverified:counts.totalDraws-total,
    ranges:[{min:7,max:13,count:values[0],percentTenths:percentTenths[0]},{min:14,max:20,count:values[1],percentTenths:percentTenths[1]},{min:21,max:27,count:values[2],percentTenths:percentTenths[2]}],
    outside:{count:values[3],percentTenths:percentTenths[3]},
  }
}

export function createDailyPrescriptionDistributionReader(load=readDailyPrescriptionDistributionCounts,clock=()=>new Date(),ttl=60_000){
  let cached:{dateKey:string;expires:number;data:DailyPrescriptionDistribution}|undefined
  let pending:{dateKey:string;promise:Promise<DailyPrescriptionDistribution>}|undefined
  let failure:{dateKey:string;until:number}|undefined
  return function get():Promise<DailyPrescriptionDistribution>{
    const start=clock()
    const dateKey=getBeijingDateKey(start)
    if(cached?.dateKey===dateKey&&cached.expires>start.getTime())return Promise.resolve(cached.data)
    if(pending){
      // Never relabel yesterday's in-flight snapshot or occupy a second DB slot.
      return pending.dateKey===dateKey?pending.promise:Promise.reject(new Error('PRESCRIPTION_DISTRIBUTION_BUSY'))
    }
    if(failure?.dateKey===dateKey&&failure.until>start.getTime())return Promise.reject(new Error('PRESCRIPTION_DISTRIBUTION_BUSY'))
    const promise=Promise.resolve().then(()=>load(dateKey)).then(counts=>{
      const data=summarizeDailyPrescriptionDistribution(dateKey,start,counts)
      cached={dateKey,expires:clock().getTime()+ttl,data}
      failure=undefined
      return data
    }).catch(error=>{
      failure={dateKey,until:clock().getTime()+5000}
      throw error
    }).finally(()=>{if(pending?.promise===promise)pending=undefined})
    pending={dateKey,promise}
    return promise
  }
}
export const getDailyPrescriptionDistribution=createDailyPrescriptionDistributionReader()
