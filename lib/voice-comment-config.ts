import { DEFAULT_VOICE_RULES,requireVoiceRules,type VoiceRules,type VoiceStage } from '@/lib/voice-comment-policy'

export type VoiceCommentPolicy=Omit<VoiceRules,'enabled'>&{
 nestedReplyEnabled:boolean;textWithVoiceEnabled:boolean;transcriptionEnabled:boolean;reportEnabled:boolean;noticeEnabled:boolean;
 audioMaxBytes:number;evidenceRetentionDays:number;penaltyDays:readonly [number,number,number];
}
export const DEFAULT_VOICE_COMMENT_POLICY:VoiceCommentPolicy={
 stages:DEFAULT_VOICE_RULES.stages,firstAdvancedDays:15,recoveryPerMiss:3,recoveryCap:15,adminExempt:true,
 nestedReplyEnabled:true,textWithVoiceEnabled:true,transcriptionEnabled:false,reportEnabled:true,noticeEnabled:true,
 audioMaxBytes:2*1024*1024,evidenceRetentionDays:90,penaltyDays:[1,7,30],
}
function int(v:unknown,min:number,max:number):number{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)throw Error('VOICE_CONFIG_INVALID');return v}
function boolean(v:unknown):boolean{if(typeof v!=='boolean')throw Error('VOICE_CONFIG_INVALID');return v}
function record(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('VOICE_CONFIG_INVALID');return v as Record<string,unknown>}
export function parseVoiceCommentPolicy(value:unknown):VoiceCommentPolicy{
 const p=record(value)
 if(!Array.isArray(p.stages)||p.stages.length!==4||!Array.isArray(p.penaltyDays)||p.penaltyDays.length!==3)throw Error('VOICE_CONFIG_INVALID')
 const stages=p.stages.map(raw=>{const x=record(raw),seconds=int(x.seconds,15,60);if(![15,30,45,60].includes(seconds))throw Error('VOICE_CONFIG_INVALID');return {seconds,registrationDays:int(x.registrationDays,0,36500),checkinDays:int(x.checkinDays,0,36500)} as VoiceStage})
 const result:VoiceCommentPolicy={stages,firstAdvancedDays:int(p.firstAdvancedDays,1,60),recoveryPerMiss:int(p.recoveryPerMiss,1,15),recoveryCap:int(p.recoveryCap,1,15),adminExempt:boolean(p.adminExempt),
 nestedReplyEnabled:boolean(p.nestedReplyEnabled),textWithVoiceEnabled:boolean(p.textWithVoiceEnabled),transcriptionEnabled:boolean(p.transcriptionEnabled),reportEnabled:boolean(p.reportEnabled),noticeEnabled:boolean(p.noticeEnabled),
 audioMaxBytes:int(p.audioMaxBytes,64*1024,5*1024*1024),evidenceRetentionDays:int(p.evidenceRetentionDays,1,3650),penaltyDays:[int(p.penaltyDays[0],1,365),int(p.penaltyDays[1],1,365),int(p.penaltyDays[2],1,365)]}
 requireVoiceRules({...result,enabled:true})
 if(result.penaltyDays[0]>result.penaltyDays[1]||result.penaltyDays[1]>result.penaltyDays[2])throw Error('VOICE_CONFIG_INVALID')
 return result
}
export function voiceRules(policy:VoiceCommentPolicy,enabled:boolean):VoiceRules{return {stages:policy.stages,firstAdvancedDays:policy.firstAdvancedDays,recoveryPerMiss:policy.recoveryPerMiss,recoveryCap:policy.recoveryCap,adminExempt:policy.adminExempt,enabled}}
