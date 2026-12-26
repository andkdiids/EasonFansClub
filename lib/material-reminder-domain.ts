import { getBeijingDateKey } from '@/lib/beijing-time'

export const REMINDER_MINUTE_MS=60_000
export const REMINDER_DAY_MINUTES=24*60
export const REMINDER_MAX_OFFSET=7*REMINDER_DAY_MINUTES
export const REMINDER_MAX_BATCH=50
export const REMINDER_CLAIM_NONCE=/^[A-Za-z0-9_-]{24,64}$/

export type ReminderOffsets={startOffsetMinutes:number|null;endOffsetMinutes:number|null}
export type MaterialReminderConfig=ReminderOffsets&{
  enabled:boolean
  title:string|null
  description:string|null
  imageUrl:string|null
  stoppedForDate:string|null
}
export type MaterialReminderActivity={id:string;status:string;startsAt:Date|null;endsAt:Date|null}
export type MaterialReminderMaterial={
  id:string;title:string;coverImageUrl:string|null;stockRemaining:number
  status:string;publishedAt:Date|null;exchangeStartAt:Date;exchangeEndAt:Date
  redemptionRule:string;linkedActivityId:string|null;linkedActivity:MaterialReminderActivity|null
}
export type ReminderState='DISABLED'|'UPCOMING'|'ACTIVE'|'PENDING'|'SOLD_OUT'|'ENDED'
export type ReminderIdentity={materialId:string;activityKey:string;redemptionDate:string}
export type MaterialReminderCard=ReminderIdentity&{
  title:string;description:string|null;imageUrl:string|null
  linkedActivityId:string|null
  exchangeStartAt:string;exchangeEndAt:string;displayStartAt:string;displayEndAt:string
  state:ReminderState;href:string
}
export type ClaimedMaterialReminder=MaterialReminderCard&{exposureId:string}

export function reminderBeijingMidnight(date:Date){
  return new Date(getBeijingDateKey(date)+'T00:00:00+08:00')
}
export function reminderIdentityKey(value:ReminderIdentity){
  return JSON.stringify([value.materialId,value.activityKey,value.redemptionDate])
}
export function validReminderIdentity(value:unknown):value is ReminderIdentity{
  if(!value||typeof value!=='object'||Array.isArray(value))return false
  const v=value as Record<string,unknown>
  return typeof v.materialId==='string'&&v.materialId.length>0&&v.materialId.length<=191&&
    typeof v.activityKey==='string'&&v.activityKey.length>0&&v.activityKey.length<=191&&
    typeof v.redemptionDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v.redemptionDate)
}
export function reminderSchedule(material:MaterialReminderMaterial){
  if(material.redemptionRule==='ACTIVITY_REGISTRATION_REQUIRED'){
    const activity=material.linkedActivity
    if(!activity||activity.id!==material.linkedActivityId||activity.status!=='PUBLISHED'||
      !activity.startsAt||!activity.endsAt||activity.startsAt>=activity.endsAt)return null
    return {start:activity.startsAt,end:activity.endsAt,activityKey:activity.id}
  }
  if(material.exchangeStartAt>=material.exchangeEndAt)return null
  return {start:material.exchangeStartAt,end:material.exchangeEndAt,activityKey:'DIRECT'}
}
export function materialReminderWindow(material:MaterialReminderMaterial,config:MaterialReminderConfig,now:Date){
  const schedule=reminderSchedule(material)
  if(!schedule)return null
  const redemptionDate=getBeijingDateKey(schedule.start)
  const midnight=reminderBeijingMidnight(schedule.start).getTime()
  const displayStartAt=new Date(midnight+(config.startOffsetMinutes??0)*REMINDER_MINUTE_MS)
  // Inclusive original exchange deadline; store the reminder end as exclusive.
  const endExclusive=Math.min(midnight+(config.endOffsetMinutes??REMINDER_DAY_MINUTES)*REMINDER_MINUTE_MS,schedule.end.getTime()+1)
  const displayEndAt=new Date(endExclusive-1)
  const state:ReminderState=!config.enabled||material.status!=='PUBLISHED'||!material.publishedAt||material.publishedAt>now
    ? 'DISABLED'
    : config.stoppedForDate===redemptionDate||endExclusive<=displayStartAt.getTime()||now.getTime()>=endExclusive
      ? 'ENDED'
      : material.stockRemaining<1
        ? 'SOLD_OUT'
        : now<displayStartAt?'PENDING':now<schedule.start?'UPCOMING':'ACTIVE'
  return {materialId:material.id,activityKey:schedule.activityKey,redemptionDate,
    exchangeStartAt:schedule.start,exchangeEndAt:schedule.end,displayStartAt,displayEndAt,state}
}
export function reminderCanClaim(state:ReminderState){return state==='UPCOMING'||state==='ACTIVE'}

/** Custom local admin times are minute-precision Beijing time. Blank inherits
 * the exchange date, so a reschedule automatically shifts the entire window.
 * End input is inclusive through its displayed minute. */
export function parseReminderOffsets(start:unknown,end:unknown,exchangeStartAt:Date):ReminderOffsets|null{
  const midnight=reminderBeijingMidnight(exchangeStartAt).getTime()
  function offset(value:unknown,ending:boolean):number|null|undefined{
    if(value===undefined||value===null||value==='')return null
    if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\+08:00$/.test(value))return undefined
    const date=new Date(value)
    if(!Number.isFinite(date.getTime())||getBeijingDateKey(date)!==value.slice(0,10))return undefined
    const minutes=(date.getTime()-midnight)/REMINDER_MINUTE_MS+(ending?1:0)
    return Number.isInteger(minutes)&&Math.abs(minutes)<=REMINDER_MAX_OFFSET?minutes:undefined
  }
  const startOffsetMinutes=offset(start,false),endOffsetMinutes=offset(end,true)
  if(startOffsetMinutes===undefined||endOffsetMinutes===undefined||
    (startOffsetMinutes??0)>=(endOffsetMinutes??REMINDER_DAY_MINUTES))return null
  return {startOffsetMinutes,endOffsetMinutes}
}
