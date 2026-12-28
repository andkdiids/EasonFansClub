import {createHash} from 'node:crypto'
import type {Prisma} from '@prisma/client'
import {shiftBeijingDateKey} from '@/lib/beijing-time'
import {advanceVoiceActivity,type VoiceActivity,type VoiceRules} from '@/lib/voice-comment-policy'

type Db=Prisma.TransactionClient
export function voiceActivityRuleHash(rules:VoiceRules){
 return createHash('sha256').update(JSON.stringify({stages:rules.stages,firstAdvancedDays:rules.firstAdvancedDays,recoveryPerMiss:rules.recoveryPerMiss,recoveryCap:rules.recoveryCap})).digest('hex')
}
function fromCheckpoint(row:{dayKey:string;everEarned:boolean;active:boolean;unrepairedDays:number;recoveryProgress:number}):VoiceActivity{
 return {lastProcessedDay:row.dayKey,everEarned:row.everEarned,active:row.active,unrepairedDays:row.unrepairedDays,recoveryProgress:row.recoveryProgress}
}
const coordinates=(userId:string,dayKey:string)=>({userId_dayKey:{userId,dayKey}})
const values=(activity:VoiceActivity,ruleHash:string)=>({ruleHash,everEarned:activity.everEarned,active:activity.active,unrepairedDays:activity.unrepairedDays,recoveryProgress:activity.recoveryProgress})
export async function seedVoiceActivityCheckpoint(tx:Db,userId:string,activity:VoiceActivity,ruleHash:string){
 await tx.voiceActivityCheckpoint.upsert({where:coordinates(userId,activity.lastProcessedDay),create:{userId,dayKey:activity.lastProcessedDay,...values(activity,ruleHash)},update:{}})
}
async function application(tx:Db,userId:string,exemptionId:string,status:'APPLIED'|'NOT_NEEDED'|'UNVERIFIED',reason:string){
 await tx.voiceActivityExemptionApplication.upsert({where:{exemptionId_userId:{exemptionId,userId}},create:{exemptionId,userId,status,reason},update:{}})
}
/** Called only after the immutable User row has been locked. An outage never
 * grants first-time advanced qualification. A historical correction must start
 * with a real closed-day checkpoint, and may not reinterpret a prior policy. */
export async function restoreVoiceActivityForExemptions(tx:Db,userId:string,previous:VoiceActivity|null,firstDay:string,ruleHash:string){
 if(!previous)return {previous,replaying:false}
 const rows=await tx.voiceActivityExemption.findMany({where:{dateKey:{gte:firstDay,lte:previous.lastProcessedDay},revokedAt:null,OR:[{userId:null},{userId}],applications:{none:{userId}}},orderBy:[{dateKey:'asc'},{id:'asc'}],take:32,select:{id:true,dateKey:true}})
 for(const row of rows){
  if(!previous.everEarned){await application(tx,userId,row.id,'NOT_NEEDED','NEVER_ADVANCED');continue}
  const anchorDay=shiftBeijingDateKey(row.dateKey,-1),anchor=await tx.voiceActivityCheckpoint.findUnique({where:coordinates(userId,anchorDay)})
  if(!anchor){await application(tx,userId,row.id,'UNVERIFIED','MISSING_CLOSED_CHECKPOINT');continue}
  if(!anchor.everEarned){await application(tx,userId,row.id,'NOT_NEEDED','NOT_ADVANCED_AT_OUTAGE');continue}
  const policyChanged=anchor.ruleHash!==ruleHash||await tx.voiceActivityCheckpoint.count({where:{userId,dayKey:{gt:anchorDay,lte:previous.lastProcessedDay},ruleHash:{not:ruleHash}}})>0
  if(policyChanged){await application(tx,userId,row.id,'UNVERIFIED','HISTORICAL_POLICY_CHANGED');continue}
  // The normal bounded activity evaluator will replay real task dates. The
  // application is recorded only once the affected date is actually closed.
  return {previous:fromCheckpoint(anchor),replaying:true}
 }
 return {previous,replaying:false}
}
/** Persist actual finalized daily states inside the same User transaction.
 * The first-unlock evaluator remains authoritative; synthetic outage dates
 * cannot contribute to it. Replays use only the real task dates supplied by
 * the original growth store and replace only these derived checkpoints. */
export async function persistClosedVoiceActivity(tx:Db,input:{userId:string;previous:VoiceActivity|null;closed:VoiceActivity;completedKeys:readonly string[];exemptKeys:readonly string[];rules:VoiceRules;ruleHash:string;firstDay:string}){
 const {userId,previous,closed,rules,ruleHash}=input
 if(previous&&closed.lastProcessedDay<previous.lastProcessedDay)throw Error('VOICE_CHECKPOINT_CURSOR_REGRESSION')
 if(previous&&previous.lastProcessedDay===closed.lastProcessedDay&&previous.everEarned===closed.everEarned&&previous.active===closed.active&&previous.unrepairedDays===closed.unrepairedDays&&previous.recoveryProgress===closed.recoveryProgress)return
 const first=previous?shiftBeijingDateKey(previous.lastProcessedDay,1):input.firstDay
 const completed=new Set(input.completedKeys),waived=new Set(input.exemptKeys)
 const exemptions=await tx.voiceActivityExemption.findMany({where:{dateKey:{gte:first,lte:closed.lastProcessedDay},revokedAt:null,OR:[{userId:null},{userId}]},select:{id:true,dateKey:true}})
 const byDay=new Map<string,string[]>()
 for(const row of exemptions){const ids=byDay.get(row.dateKey)??[];ids.push(row.id);byDay.set(row.dateKey,ids)}
 if(previous?.everEarned){
  let state=previous,day=first,steps=0
  while(day<=closed.lastProcessedDay){
   if(++steps>35)throw Error('VOICE_CHECKPOINT_RANGE_LIMIT')
   const actual=completed.has(day)
   state=advanceVoiceActivity({previous:state,today:shiftBeijingDateKey(day,1),coverageFrom:day,completedKeys:actual?[day]:[],exemptKeys:waived.has(day)?[day]:[],advancedLongQualified:true,rules})
   for(const id of byDay.get(day)??[])await application(tx,userId,id,actual?'NOT_NEEDED':'APPLIED',actual?'REAL_TASK_COMPLETE':'OUTAGE_DAY_EXEMPTED')
   await tx.voiceActivityCheckpoint.upsert({where:coordinates(userId,day),create:{userId,dayKey:day,...values(state,ruleHash)},update:values(state,ruleHash)})
   day=shiftBeijingDateKey(day,1)
  }
  if(JSON.stringify(state)!==JSON.stringify(closed)){
   // Property order differs for typed snapshots; compare all actual facts.
   if(state.lastProcessedDay!==closed.lastProcessedDay||state.everEarned!==closed.everEarned||state.active!==closed.active||state.unrepairedDays!==closed.unrepairedDays||state.recoveryProgress!==closed.recoveryProgress)throw Error('VOICE_CHECKPOINT_MISMATCH')
  }
 }else{
  for(const ids of byDay.values())for(const id of ids)await application(tx,userId,id,'NOT_NEEDED','FIRST_UNLOCK_REQUIRES_REAL_TASKS')
  await tx.voiceActivityCheckpoint.upsert({where:coordinates(userId,closed.lastProcessedDay),create:{userId,dayKey:closed.lastProcessedDay,...values(closed,ruleHash)},update:values(closed,ruleHash)})
 }
}
