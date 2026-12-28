import { getBeijingDateKey } from '@/lib/beijing-time'

export type VoiceSeconds=0|15|30|45|60
export type VoiceStage={seconds:Exclude<VoiceSeconds,0>;registrationDays:number;checkinDays:number}
export const DEFAULT_STAGES:readonly VoiceStage[]=Object.freeze([
 {seconds:15,registrationDays:15,checkinDays:10},
 {seconds:30,registrationDays:60,checkinDays:10},
 {seconds:45,registrationDays:100,checkinDays:90},
 {seconds:60,registrationDays:150,checkinDays:120},
])
export type VoiceRules={stages:readonly VoiceStage[];firstAdvancedDays:number;recoveryPerMiss:number;recoveryCap:number;adminExempt:boolean;enabled:boolean}
export const DEFAULT_VOICE_RULES:VoiceRules={stages:DEFAULT_STAGES,firstAdvancedDays:15,recoveryPerMiss:3,recoveryCap:15,adminExempt:true,enabled:true}
export type VoiceActivity={everEarned:boolean;active:boolean;unrepairedDays:number;recoveryProgress:number;lastProcessedDay:string}
export type VoicePenalty={permanent:boolean;startsAt:Date;endsAt:Date|null;confirmedCount:number}
const DAY_MS=86400_000

function dayIndex(key:string){
 const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(key)
 if(!match)throw Error('VOICE_INVALID_DAY')
 const date=new Date(Date.UTC(Number(match[1]),Number(match[2])-1,Number(match[3])))
 if(date.toISOString().slice(0,10)!==key)throw Error('VOICE_INVALID_DAY')
 return Math.floor(date.getTime()/DAY_MS)
}
function dayKey(index:number){return new Date(index*DAY_MS).toISOString().slice(0,10)}
function validInt(n:number,min=0,max=100_000){return Number.isSafeInteger(n)&&n>=min&&n<=max}
export function requireVoiceRules(r:VoiceRules){
 const actual=r.stages.map(s=>s.seconds)
 if(actual.length!==4||actual[0]!==15||actual.slice(1).some((v,i)=>![30,45,60].includes(v)||v<actual[i])||!validInt(r.firstAdvancedDays,1,365)||!validInt(r.recoveryPerMiss,1,15)||!validInt(r.recoveryCap,1,15)||r.stages.some((s,i)=>!validInt(s.registrationDays,0,36500)||!validInt(s.checkinDays,0,36500)||(i>0&&(s.registrationDays<r.stages[i-1].registrationDays||s.checkinDays<r.stages[i-1].checkinDays))))throw Error('VOICE_INVALID_RULES')
}
export function longestConsecutiveCheckin(keys:readonly string[],today:string,previous=0){
 if(!validInt(previous,0,36500))throw Error('VOICE_INVALID_LONGEST')
 const end=dayIndex(today),days=[...new Set(keys.map(dayIndex))].filter(d=>d<=end).sort((a,b)=>a-b)
 let best=previous,current=0,last=-Infinity
 for(const day of days){current=day===last+1?current+1:1;best=Math.max(best,current);last=day}
 return best
}
export function realTaskStreak(keys:readonly string[],today:string){
 const todayIndex=dayIndex(today),completed=new Set(keys.map(dayIndex))
 const end=completed.has(todayIndex)?todayIndex:todayIndex-1
 let n=0
 while(completed.has(end-n))n++
 return n
}
export function voiceLongQualification(createdAt:Date,now:Date,longest:number,rules=DEFAULT_VOICE_RULES){
 requireVoiceRules(rules);if(!Number.isFinite(createdAt.getTime())||!Number.isFinite(now.getTime())||createdAt>now||!validInt(longest,0,36500))throw Error('VOICE_INVALID_GROWTH')
 const registrationDays=Math.floor((now.getTime()-createdAt.getTime())/DAY_MS)
 const stage=rules.stages.reduce((best,item,index)=>registrationDays>=item.registrationDays&&longest>=item.checkinDays?index+1:best,0)
 const highest:VoiceSeconds=stage?rules.stages[stage-1].seconds:0
 return {registrationDays,longest,highest,stage}
}
export function recoveryRequired(missing:number,rules=DEFAULT_VOICE_RULES){
 requireVoiceRules(rules);if(!validInt(missing,0,36500))throw Error('VOICE_INVALID_RECOVERY')
 return Math.min(missing*rules.recoveryPerMiss,rules.recoveryCap)
}
/** Input completion keys are the existing growth-task settlement's real completed day keys.
 * coverageFrom must represent a fully queried range, not a partial cache. The caller
 * reads real growth data independently and stores the result under a user lock/version.
 * A day covered by an audited voice-only exemption can preserve continuity, but never
 * fabricates an actual first-15-day completion or advances the actual recovery counter. */
export function advanceVoiceActivity(input:{previous:VoiceActivity|null;today:string;completedKeys:readonly string[];exemptKeys?:readonly string[];coverageFrom:string;advancedLongQualified:boolean;rules?:VoiceRules}):VoiceActivity{
 const r=input.rules??DEFAULT_VOICE_RULES;requireVoiceRules(r)
 const today=dayIndex(input.today),coverage=dayIndex(input.coverageFrom),completed=new Set(input.completedKeys.map(dayIndex)),exempt=new Set((input.exemptKeys??[]).map(dayIndex))
 if(coverage>today)throw Error('VOICE_INCOMPLETE_ACTIVITY_SOURCE')
 const lastClosed=today-1,end=completed.has(today)||exempt.has(today)?today:lastClosed
 const previous=input.previous
 if(!previous?.everEarned){
  const requiredFrom=(completed.has(today)?today:lastClosed)-r.firstAdvancedDays+1
  if(input.advancedLongQualified&&coverage>requiredFrom)throw Error('VOICE_INCOMPLETE_ACTIVITY_SOURCE')
  const qualifies=input.advancedLongQualified&&realTaskStreak(input.completedKeys,input.today)>=r.firstAdvancedDays
  return {everEarned:qualifies,active:qualifies,unrepairedDays:0,recoveryProgress:0,lastProcessedDay:dayKey(end)}
 }
 if(!validInt(previous.unrepairedDays,0,36500)||!validInt(previous.recoveryProgress,0,36500)||previous.active&&(previous.unrepairedDays!==0||previous.recoveryProgress!==0)||!previous.active&&previous.unrepairedDays===0)throw Error('VOICE_INVALID_ACTIVITY_STATE')
 const prior=dayIndex(previous.lastProcessedDay)
 if(prior>today||coverage>prior+1&&end>prior)throw Error('VOICE_INCOMPLETE_ACTIVITY_SOURCE')
 if(end<=prior)return previous
 let active=previous.active,missing=previous.unrepairedDays,recovery=previous.recoveryProgress
 for(let cursor=prior+1;cursor<=end;cursor++){
  if(completed.has(cursor)){
   if(!active){recovery++;if(recovery>=recoveryRequired(missing,r)){active=true;missing=0;recovery=0}}
  }else if(exempt.has(cursor)){
   // Explicitly audited outage date: no penalty and no invented completed task.
   continue
  }else{
   if(cursor>=today)throw Error('VOICE_UNCLOSED_DAY')
   active=false;missing++;recovery=0
   if(!validInt(missing,0,36500))throw Error('VOICE_ACTIVITY_LIMIT')
  }
 }
 return {everEarned:true,active,unrepairedDays:missing,recoveryProgress:recovery,lastProcessedDay:dayKey(end)}
}
export function penaltyIsActive(penalty:VoicePenalty|null,now:Date){
 return Boolean(penalty&&(penalty.permanent||penalty.endsAt&&penalty.endsAt>now))
}
export function voicePermission(input:{now:Date;longQualification:VoiceSeconds;activity:VoiceActivity;admin:boolean;globallyBlocked:boolean;penalty:VoicePenalty|null;historicalMax:VoiceSeconds;rules?:VoiceRules}){
 const r=input.rules??DEFAULT_VOICE_RULES;requireVoiceRules(r)
 const ordinary=input.longQualification>=30&&input.activity.everEarned&&input.activity.active?input.longQualification:input.longQualification>=15?15:0
 const candidate:VoiceSeconds=input.admin&&r.adminExempt?60:ordinary
 const actual:VoiceSeconds=!r.enabled||input.globallyBlocked||penaltyIsActive(input.penalty,input.now)?0:candidate
 return {candidate,actual,historicalMax:Math.max(input.historicalMax,actual) as VoiceSeconds,required:recoveryRequired(input.activity.unrepairedDays,r),remaining:Math.max(0,recoveryRequired(input.activity.unrepairedDays,r)-input.activity.recoveryProgress)}
}
/** Invoke only after a unique, human-confirmed violation has been accepted in the
 * same user transaction. A report, transcript or duplicate event must never invoke it. */
export function nextConfirmedVoicePenalty(previous:VoicePenalty|null,priorEffectiveCount:number,confirmedAt:Date,penaltyDays:readonly [number,number,number]=[1,7,30]):VoicePenalty{
 if(!validInt(priorEffectiveCount,0,36500)||!Number.isFinite(confirmedAt.getTime()))throw Error('VOICE_INVALID_PENALTY')
 const confirmedCount=priorEffectiveCount+1
 if(confirmedCount>=4||previous?.permanent)return {permanent:true,startsAt:confirmedAt,endsAt:null,confirmedCount}
 if(penaltyDays.some((days,i)=>!validInt(days,1,365)||(i>0&&days<penaltyDays[i-1])))throw Error('VOICE_INVALID_PENALTY_RULES')
 const days=penaltyDays[confirmedCount-1]
 const newEnd=confirmedAt.getTime()+days*DAY_MS,oldEnd=previous?.endsAt?.getTime()??0
 return {permanent:false,startsAt:confirmedAt,endsAt:new Date(Math.max(newEnd,oldEnd)),confirmedCount}
}
export function beijingVoiceDay(now:Date){return getBeijingDateKey(now)}

// A completed current day can provisionally unlock/recover immediately. Only closed days
// are durable in the finalized cursor: a later valid-task reversal today must be re-evaluated.
export function evaluateVoiceActivityPair(input:Parameters<typeof advanceVoiceActivity>[0]&{closedAdvancedLongQualified:boolean}){
 const {today,completedKeys,exemptKeys,closedAdvancedLongQualified,...rest}=input
 const closed=advanceVoiceActivity({...rest,today,completedKeys:completedKeys.filter(day=>day<today),exemptKeys:exemptKeys?.filter(day=>day<today),advancedLongQualified:closedAdvancedLongQualified})
 const current=advanceVoiceActivity({...rest,previous:closed,today,completedKeys,exemptKeys,advancedLongQualified:input.advancedLongQualified})
 return {closed,current}
}
