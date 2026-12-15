import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
async function main(){
  assert.equal(process.env.ACTIVITY_MOTION_FIXTURE,'1')
  const db=new URL(readFileSync(process.env.TEMP+'/dot-event-motion-fixture-v1.url','utf8'))
  assert.equal(db.protocol,'mysql:');assert.equal(db.hostname,'127.0.0.1');assert.equal(db.port,'33381');assert.equal(db.pathname,'/detail_fixture')
  process.env.DATABASE_URL=db.toString()
  const {prisma}=await import('../../lib/prisma')
  const {readActivityDiscovery}=await import('../../lib/activity-discovery')
  const {activitySelect,serializeActivityRow}=await import('../../lib/activity-data')
  const {sortActivities}=await import('../../lib/activity')
  const {visibleMemoirActivities}=await import('../../lib/annual-memoir-entry')
  const now=new Date()
  try{
    await prisma.activity.createMany({data:Array.from({length:313},(_,i)=>({title:'基准活动 '+i,description:'模拟活动正文。'.repeat(125),type:'OTHER',status:'PUBLISHED',startsAt:new Date(now.getTime()+(i<250?-7200:i<253?-1800:1800+i)*1000),endsAt:new Date(now.getTime()+(i<250?-3600:7200+i)*1000),isPinned:i%20===0}))})
    const old=async()=>{
      const rows=await prisma.activity.findMany({where:{status:{in:['PUBLISHED']},...visibleMemoirActivities(now,true)},orderBy:[{isPinned:'desc'},{sortOrder:'asc'},{startsAt:'asc'},{createdAt:'desc'}],take:300,select:activitySelect})
      const sorted=sortActivities(rows.map(row=>serializeActivityRow(row,now)),now)
      return {activities:sorted.slice(0,24),total:sorted.length,page:1,pageSize:24,pageCount:Math.max(1,Math.ceil(sorted.length/24))}
    }
    const next=()=>readActivityDiscovery({status:'ALL',page:1,pageSize:24},now)
    const oldResult=await old(), nextResult=await next()
    assert.equal(oldResult.total,300)
    assert.ok(nextResult.total>=313)
    const measure=async(fn:typeof old)=>{const a=performance.now();JSON.stringify(await fn());return performance.now()-a}
    const times=[[],[]] as [number[],number[]]
    for(let i=0;i<20;i++){if(i%2){times[1].push(await measure(next));times[0].push(await measure(old))}else{times[0].push(await measure(old));times[1].push(await measure(next))}}
    const summary=(values:number[])=>{const sorted=values.sort((a,b)=>a-b);return {medianMs:+((sorted[9]+sorted[10])/2).toFixed(2),p95Ms:+sorted[18].toFixed(2)}}
    console.log(JSON.stringify({scope:'local isolated warmed MySQL fetch+serialize; not HTTP or production',baseline:{...summary(times[0]),total:oldResult.total,bytes:Buffer.byteLength(JSON.stringify(oldResult))},current:{...summary(times[1]),total:nextResult.total,bytes:Buffer.byteLength(JSON.stringify(nextResult))}},null,2))
  }finally{await prisma.$disconnect()}
}
void main().catch(error=>{console.error(error);process.exitCode=1})
