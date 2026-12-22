import { clipWithinApprovedInterval,type CdClipRange } from './badge-cd-clip'
export type CdRightsApproval={evidenceRef:string;startMs:number;endMs:number;expiresAtMs:number;approved:true}
export function parseCdRightsApproval(input:unknown,range:CdClipRange,now=Date.now()):CdRightsApproval|null{
  if(!input||typeof input!=='object'||Array.isArray(input))return null
  const v=input as Partial<CdRightsApproval>
  if(v.approved!==true||typeof v.evidenceRef!=='string'||v.evidenceRef.trim().length<3||v.evidenceRef.length>250
    ||typeof v.startMs!=='number'||typeof v.endMs!=='number'||typeof v.expiresAtMs!=='number'
    ||v.endMs>2147483647||!clipWithinApprovedInterval(range,{approved:true,startMs:v.startMs,endMs:v.endMs,expiresAtMs:v.expiresAtMs},now))return null
  return {approved:true,evidenceRef:v.evidenceRef.trim(),startMs:v.startMs,endMs:v.endMs,expiresAtMs:v.expiresAtMs}
}
