import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activityDiscoveryGroups, discoveryWindow, orderLiveActivities, publicActivityDiscoveryWhere } from '../lib/activity-discovery'
import { getActivityDisplayStatus } from '../lib/activity'
import { getActivityRegistrationState } from '../lib/activity-registration-shared'

const now = new Date('2026-12-15T04:00:00Z')

test('public discovery excludes draft, cancelled and invisible memoirs before pagination',()=>{
  const where=publicActivityDiscoveryWhere({query:'%_'},now)
  assert.equal(where.status,'PUBLISHED')
  const [visibility,suggestionVisibility,search]=where.AND as import('@prisma/client').Prisma.ActivityWhereInput[]
  assert.deepEqual(suggestionVisibility,process.env.TOPIC_SUGGESTION_ENABLED==='1'?{}:{TopicSuggestionProgram:{is:null}})
  assert.deepEqual(visibility.OR?.[0],{annualMemoirConfig:{is:null}})
  assert.deepEqual(visibility.OR?.[1]?.annualMemoirConfig,{is:{enabled:true,publishedYear:{not:null},previewAt:{lte:now},reservationPoints:{gte:0},annualBadgeId:{not:null},showInActivityCenter:true}})
  assert.deepEqual(search.OR?.[2],{description:{contains:'\\%\\_'}})
  assert.deepEqual(activityDiscoveryGroups('DRAFT',now),[])
  assert.deepEqual(activityDiscoveryGroups('CANCELLED',now),[])
})

test('suggestion visibility defaults dark and only explicit runtime flag allows the dedicated subtype',()=>{
  const saved=process.env.TOPIC_SUGGESTION_ENABLED
  try{
    delete process.env.TOPIC_SUGGESTION_ENABLED
    assert.deepEqual((publicActivityDiscoveryWhere({},now).AND as import('@prisma/client').Prisma.ActivityWhereInput[])[1],{TopicSuggestionProgram:{is:null}})
    process.env.TOPIC_SUGGESTION_ENABLED='1'
    assert.deepEqual((publicActivityDiscoveryWhere({},now).AND as import('@prisma/client').Prisma.ActivityWhereInput[])[1],{})
  }finally{if(saved===undefined)delete process.env.TOPIC_SUGGESTION_ENABLED;else process.env.TOPIC_SUGGESTION_ENABLED=saved}
})

test('discovery unions upcoming into default view without changing true lifecycle',()=>{
  assert.deepEqual(activityDiscoveryGroups('ONGOING',now).map(g=>g.state),['ONGOING','UPCOMING'])
  assert.deepEqual(activityDiscoveryGroups('ALL',now).map(g=>g.state),['ONGOING','UPCOMING','ENDED'])
  assert.deepEqual(activityDiscoveryGroups('UPCOMING',now).map(g=>g.state),['UPCOMING'])
  assert.deepEqual(activityDiscoveryGroups('ENDED',now).map(g=>g.state),['ENDED'])
  const tomorrow = {status:'PUBLISHED' as const,startsAt:new Date(now.getTime()+86_400_000)}
  assert.equal(getActivityDisplayStatus(tomorrow,now),'UPCOMING')
  assert.equal(getActivityRegistrationState(tomorrow,0,now).canRegister,true)
})

test('page consumes status groups without losing or repeating rows at group boundaries',()=>{
  assert.deepEqual(discoveryWindow([2,4,10],0,4),[{skip:0,take:2},{skip:0,take:2},{skip:0,take:0}])
  assert.deepEqual(discoveryWindow([2,4,10],4,4),[{skip:2,take:0},{skip:2,take:2},{skip:0,take:2}])
  assert.deepEqual(discoveryWindow([2,4,10],8,4),[{skip:2,take:0},{skip:4,take:0},{skip:2,take:4}])
  assert.deepEqual(discoveryWindow([0,0,0],0,4),Array.from({length:3},()=>({skip:0,take:0})))
  for(let a=0;a<11;a++)for(let b=0;b<11;b++)for(let c=0;c<11;c++){
    const groups=[a,b,c].map((count,index)=>Array.from({length:count},(_,i)=>index+':'+i))
    for(let offset=0;offset<a+b+c+5;offset+=5){
      assert.deepEqual(discoveryWindow([a,b,c],offset,5).flatMap(({skip,take},i)=>groups[i].slice(skip,skip+take)),groups.flat().slice(offset,offset+5))
    }
  }
})

test('live ranking uses actual registration capacity, then end date and stable tie breaker',()=>{
  const base={status:'PUBLISHED' as const,type:'OTHER' as const, isPinned:false,isFeatured:false,endsAt:now,createdAt:now,sortOrder:0,registrationStartAt:null,registrationEndAt:null,signupLimit:1,_count:{ActivityRegistration:0}}
  const rows=[
    {...base,id:'full',_count:{ActivityRegistration:1}},
    {...base,id:'open-later',endsAt:new Date(now.getTime()+1000)},
    {...base,id:'open-b'},
    {...base,id:'open-a'},
  ]
  assert.deepEqual(orderLiveActivities(rows,now).map(row=>row.id),['open-a','open-b','open-later','full'])
})
