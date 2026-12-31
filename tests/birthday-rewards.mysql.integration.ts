import assert from 'node:assert/strict'
import { prisma } from '@/lib/prisma'
import { getBeijingDateKey } from '@/lib/beijing-time'
import { getCurrentZodiacSign, resolveZodiac } from '@/lib/zodiac'
import { countTodayBirthdays, runDailyBirthdayRewards } from '@/lib/birthday'
import { lunarBirthdayCountFilter } from '@/lib/lunar-birthday'
import { runDailyJob } from '@/lib/daily-job-execution'
import { createBirthdayRewardSchedule } from '@/lib/birthday-reward-worker'

async function yearBoundary() {
 const before=getBeijingDateKey(new Date('2026-12-31T15:59:59Z'))
 const after=getBeijingDateKey(new Date('2026-12-31T16:00:00Z'))
 assert.equal(before,'2026-12-31');assert.equal(after,'2027-01-01')
 const lunar={lunarBirthMonth:11,lunarBirthDay:24,lunarBirthIsLeap:false}
 const fixture=(username:string,data:object)=>prisma.user.create({data:{username,usernameNormalized:username,nickname:username,passwordHash:'fixture',points:100,status:'ACTIVE',...data}})
 const [a,b,c]=await Promise.all([fixture('boundary-lunar-only',lunar),fixture('boundary-solar-only',{birthMonth:1,birthDay:1}),fixture('boundary-both',{birthMonth:1,birthDay:1,...lunar})])
 const birthday=await prisma.badge.create({data:{name:'QA birthday',slug:'birthday-commemorative',code:'birthday-commemorative',grantType:'AUTO',isEnabled:true,isActive:true}})
 assert.equal(await countTodayBirthdays(before),0)
 assert.equal(await countTodayBirthdays(after),3,'lunar and solar union counts three distinct people')
 await runDailyBirthdayRewards(before)
 assert.equal(await prisma.userBadge.count({where:{badgeId:birthday.id}}),0)
 await Promise.all([runDailyBirthdayRewards(after),runDailyBirthdayRewards(after)])
 assert.equal((await runDailyBirthdayRewards(after)).status,'already_completed')
 for(const [u,expected] of [[a,0],[b,1],[c,1]] as const){
  assert.equal(await prisma.userBadge.count({where:{userId:u.id,badgeId:birthday.id}}),expected)
  assert.equal(await prisma.notification.count({where:{recipientId:u.id,type:'BIRTHDAY_GREETING'}}),expected)
  assert.equal((await prisma.user.findUniqueOrThrow({where:{id:u.id},select:{points:true}})).points,100)
 }
 console.log('LUNAR_BIRTHDAY_YEAR_BOUNDARY_MYSQL=PASS Beijing midnight, distinct three users, Gregorian-only awards, retries idempotent')
}

async function main() {
 const db=new URL(process.env.DATABASE_URL || '')
 assert.equal(db.protocol,'mysql:');assert.equal(db.hostname,'127.0.0.1');assert.ok(['/birthday_rewards_qa','/birthday_boundary_qa'].includes(db.pathname))
 assert.equal(process.env.GITHUB_ACTIONS,'true')
 if(db.pathname==='/birthday_boundary_qa')return yearBoundary()
 const now=new Date(), dateKey=getBeijingDateKey(now), [,month,day]=dateKey.split('-').map(Number)
 const zodiac=getCurrentZodiacSign(now)
 assert.ok(zodiac)
 const days=Array.from({length:12},(_,i)=>i+1).flatMap(m=>Array.from({length:28},(_,i)=>({m,d:i+1})))
 const same=days.find(x=>resolveZodiac(x.m,x.d)===zodiac&&(x.m!==month||x.d!==day))!
 const other=days.find(x=>resolveZodiac(x.m,x.d)!==zodiac)!
 const add=async(name:string,m:number,d:number)=>prisma.user.create({data:{username:name,usernameNormalized:name,nickname:name,passwordHash:'fixture',birthMonth:m,birthDay:d,points:100,status:'ACTIVE'}})
 const [today,neighbor,outsider]=await Promise.all([add('birthday-worker-today',month,day),add('birthday-worker-zodiac',same.m,same.d),add('birthday-worker-outsider',other.m,other.d)])
 const lunar=lunarBirthdayCountFilter(dateKey)
 assert.ok(lunar,'test date should be covered by the checked-in official calendar')
 const parts={lunarBirthMonth:lunar.lunarBirthMonth,lunarBirthDay:lunar.lunarBirthDay.in[0]!,lunarBirthIsLeap:lunar.lunarBirthIsLeap.in[0]!}
 await prisma.user.update({where:{id:today.id},data:parts})
 const lunarOnly=await prisma.user.create({data:{username:'qa-lunar-only',usernameNormalized:'qa-lunar-only',nickname:'qa-lunar-only',passwordHash:'fixture',...parts,points:100,status:'ACTIVE'}})
 await prisma.user.create({data:{username:'qa-lunar-deleted',usernameNormalized:'qa-lunar-deleted',nickname:'qa-lunar-deleted',passwordHash:'fixture',...parts,isDeleted:true,points:100,status:'ACTIVE'}})
 assert.equal(await countTodayBirthdays(dateKey),2,'Gregorian and lunar same user counted once; lunar-only counted; deleted excluded')
 const birthday=await prisma.badge.create({data:{name:'QA生日',slug:'birthday-commemorative',code:'birthday-commemorative',grantType:'AUTO',isEnabled:true,isActive:true}})
 const star=await prisma.badge.create({data:{name:'QA星座',slug:'qa-zodiac',code:'qa-zodiac',grantType:'AUTO',isEnabled:true,isActive:true,BadgeRule:{create:{ruleType:'BIRTHDAY_ZODIAC',configJson:{zodiac}}}}})
 const schedule=createBirthdayRewardSchedule({now:()=>now,held:()=>false,onResult:()=>{},run:runDailyBirthdayRewards})
 await Promise.all([schedule.tick(),runDailyBirthdayRewards(dateKey),runDailyBirthdayRewards(dateKey)])
 const result=await runDailyBirthdayRewards(dateKey)
 assert.equal(result.status,'already_completed')
 assert.equal((await prisma.dailyJobExecution.findUniqueOrThrow({where:{jobKey_dateKey:{jobKey:'birthday-rewards',dateKey}}})).status,'SUCCEEDED')
 const getBadge=async(userId:string,badgeId:string)=>prisma.userBadge.count({where:{userId,badgeId}})
 assert.equal(await getBadge(today.id,birthday.id),1);assert.equal(await getBadge(today.id,star.id),1)
 assert.equal(await getBadge(neighbor.id,birthday.id),0);assert.equal(await getBadge(neighbor.id,star.id),1)
 assert.equal(await getBadge(outsider.id,birthday.id),0);assert.equal(await getBadge(outsider.id,star.id),0)
 assert.equal(await getBadge(lunarOnly.id,birthday.id),0);assert.equal(await getBadge(lunarOnly.id,star.id),0)
 assert.equal(await prisma.notification.count({where:{recipientId:lunarOnly.id,type:'BIRTHDAY_GREETING'}}),0)
 assert.equal(await prisma.notification.count({where:{recipientId:today.id,type:'BIRTHDAY_GREETING'}}),1)
 assert.equal(await prisma.notification.count({where:{recipientId:{in:[neighbor.id,outsider.id]},type:'BIRTHDAY_GREETING'}}),0)
 for(const user of [today,neighbor,outsider,lunarOnly])assert.equal((await prisma.user.findUniqueOrThrow({where:{id:user.id},select:{points:true}})).points,100)
 let calls=0
 await assert.rejects(runDailyJob({jobKey:'birthday-worker-retry-qa',dateKey,run:async()=>{calls++;throw Error('fixture failed')}}))
 const retries=await Promise.all([1,2,3].map(()=>runDailyJob({jobKey:'birthday-worker-retry-qa',dateKey,run:async()=>{calls++}})))
 assert.equal(retries.filter(r=>r.executed).length,1);assert.equal(calls,2)
 await schedule.stop()
 console.log('BIRTHDAY_REWARDS_MYSQL=PASS automatic Beijing day, exact ownership, noneligible exclusion, idempotent notifications and retry lease')
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>prisma.$disconnect())
