import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
async function main() {
  const url=new URL(process.env.ACTIVITY_DISCOVERY_TEST_DATABASE_URL ?? 'mysql://invalid')
  if(url.protocol!=='mysql:' || url.hostname!=='127.0.0.1' || url.pathname!=='/event_fixture' || !url.port) throw new Error('Use a disposable loopback MySQL database named event_fixture')
  process.env.DATABASE_URL=url.toString()
  const db=new PrismaClient({datasourceUrl:url.toString()})
  try {
    const {readActivityDiscovery}=await import('../../lib/activity-discovery')
    const now=new Date('2026-12-15T04:00:00Z')
    const past=new Date(now.getTime()-3600000), future=new Date(now.getTime()+3600000)
    const marker='EventQuery'+Date.now()
    const row=(id:string, data:object) => ({id:marker+id,title:marker+' '+id,description:'Fixture',status:'PUBLISHED' as const,...data})
    await db.activity.createMany({data:[
      ...Array.from({length:310},(_,i)=>row('ended'+i,{isPinned:true,startsAt:past,endsAt:past})),
      row('ongoing',{startsAt:now,endsAt:now}),
      row('upcoming',{startsAt:future,endsAt:future}),
      row('draft',{status:'DRAFT',startsAt:past,endsAt:future}),
      row('100% real',{startsAt:future,endsAt:future,type:'OTHER'}),
    ]})
    const defaultPage=await readActivityDiscovery({status:'ONGOING',query:marker,pageSize:2},now,db)
    assert.deepEqual(defaultPage.activities.map(a=>a.displayStatus),['ONGOING','UPCOMING'])
    assert.equal(defaultPage.total,3)
    const allMiddle=await readActivityDiscovery({status:'ALL',query:marker,page:2,pageSize:2},now,db)
    assert.deepEqual(allMiddle.activities.map(a=>a.displayStatus),['UPCOMING','ENDED'])
    assert.equal(allMiddle.total,313)
    const last=await readActivityDiscovery({status:'ALL',query:marker,page:157,pageSize:2},now,db)
    assert.equal(last.activities.length,1); assert.equal(last.activities[0].displayStatus,'ENDED')
    const upcoming=await readActivityDiscovery({status:'UPCOMING',query:marker},now,db)
    assert.equal(upcoming.total,2)
    const ended=await readActivityDiscovery({status:'ENDED',query:marker},now,db)
    assert.equal(ended.total,310)
    const literal=await readActivityDiscovery({status:'ALL',query:marker+' 100%',type:'OTHER'},now,db)
    assert.deepEqual(literal.activities.map(a=>a.id),[marker+'100% real'])
    console.log('PASS real MySQL: four filters; 313 visible events across pages; pinned ended events stay below ongoing/upcoming; literal wildcard search')
  }finally{await db.$disconnect()}
}
void main().catch(error=>{console.error(error);process.exitCode=1})
