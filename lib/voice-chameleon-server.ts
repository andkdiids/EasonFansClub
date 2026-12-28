import type {Prisma} from '@prisma/client'
import {CHAMELEON_RATE,CHAMELEON_RAW_WAV_LIMIT,DEFAULT_CHAMELEON_POLICY,chameleonCanSelect,chameleonEffectUnlocked,parseChameleonPolicy,planChameleonLength,type ChameleonPolicy} from '@/lib/voice-chameleon-policy'
export const CHAMELEON_CONFIG_ID='VOICE_CHAMELEON_V1'
export type ChameleonSelection={effectId:string;effectVersion:number;sourceMs:number}
type Permission={enabled:boolean;seconds:number;historicalMaxSeconds:number;adminExempt:boolean;audioMaxBytes:number}
type Db=Prisma.TransactionClient
export class ChameleonError extends Error{constructor(readonly code:string,readonly status=400){super(code);this.name='ChameleonError'}}
export async function readChameleonConfig(db:Db){
 const row=await db.chameleonVoiceConfig.findUnique({where:{id:CHAMELEON_CONFIG_ID},select:{version:true,policy:true}})
 return {version:row?.version??0,policy:row?parseChameleonPolicy(row.policy):DEFAULT_CHAMELEON_POLICY}
}
export function parseChameleonSelection(params:URLSearchParams):ChameleonSelection|null{
 const effectId=params.get('effectId'),effectVersion=params.get('effectVersion'),sourceMs=params.get('sourceMs')
 if(effectId===null&&effectVersion===null&&sourceMs===null)return null
 if(!effectId||effectId==='original'||!/^[a-z0-9-]{1,40}$/.test(effectId)||!effectVersion||!/^[1-9]\d{0,9}$/.test(effectVersion)||!sourceMs||!/^\d{1,5}$/.test(sourceMs)||Number(sourceMs)<1000||Number(sourceMs)>60_000)throw new ChameleonError('CHAMELEON_SELECTION_INVALID')
 return {effectId,effectVersion:Number(effectVersion),sourceMs:Number(sourceMs)}
}
export async function chameleonPermissionView(db:Db,permission:Permission){
 const {policy}=await readChameleonConfig(db)
 return {enabled:policy.enabled&&permission.enabled,effects:policy.enabled?policy.effects.filter(e=>e.enabled||e.id==='original').map(e=>({...e,unlocked:chameleonEffectUnlocked(e,permission.historicalMaxSeconds,permission.adminExempt)})):[]}
}
/** The original recording stays local. sourceMs is a constrained client claim,
 * not proof of an unsubmitted recording; the canonical final PCM is always verified. */
export async function requireChameleonSelection(db:Db,selection:ChameleonSelection,permission:Permission,lock=false){
 if(lock)await db.$queryRaw`SELECT id FROM ChameleonVoiceConfig WHERE id=${CHAMELEON_CONFIG_ID} FOR UPDATE`
 const {policy}=await readChameleonConfig(db)
 if(!permission.enabled||!chameleonCanSelect(policy,selection.effectId,selection.effectVersion,permission))throw new ChameleonError('CHAMELEON_EFFECT_UNAVAILABLE',403)
 if(selection.sourceMs>permission.seconds*1000)throw new ChameleonError('CHAMELEON_SOURCE_DURATION_LIMIT',400)
 const effect=policy.effects.find(e=>e.id===selection.effectId)!
 const plan=planChameleonLength(Math.round(selection.sourceMs*CHAMELEON_RATE/1000),permission.seconds,effect.params)
 return {effect,plan}
}
/** Processed PCM WAV is larger than encoded voice but bounded to a single
 * 60s mono 24k signed-16 file; the original upload size and final AAC cap stay unchanged. */
export function chameleonInputLimit(permission:Permission,selection:ChameleonSelection|null,mime:string){
 if(!selection)return permission.audioMaxBytes
 if(mime.toLowerCase().split(';')[0].trim()!=='audio/wav')throw new ChameleonError('CHAMELEON_FORMAT_INVALID',415)
 return Math.min(CHAMELEON_RAW_WAV_LIMIT,permission.seconds*CHAMELEON_RATE*2+44)
}
export function assertChameleonRenderedDuration(actualMs:number,plannedMs:number){if(Math.abs(actualMs-plannedMs)>65)throw new ChameleonError('CHAMELEON_OUTPUT_DURATION_MISMATCH',400)}
export function versionChameleonPolicy(previous:ChameleonPolicy,next:ChameleonPolicy,version:number):ChameleonPolicy{
 const effects=next.effects.map(effect=>{
  const old=previous.effects.find(e=>e.id===effect.id)!
  // Presentation, entitlement and DSP parameters all invalidate unconsumed selections.
  const changed=JSON.stringify({...old,version:0})!==JSON.stringify({...effect,version:0})
  return {...effect,version:old.version+(changed?1:0)}
 })
 return parseChameleonPolicy({enabled:next.enabled,version,effects})
}