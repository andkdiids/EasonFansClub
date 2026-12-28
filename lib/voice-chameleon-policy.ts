/** Browser/server shared catalog. Declarative, bounded DSP parameters only. */
export const CHAMELEON_RATE=24_000
export const CHAMELEON_RAW_WAV_LIMIT=60*CHAMELEON_RATE*2+44
export const CHAMELEON_ICONS=['mic','bolt','music','child','alien','chip','planet','radio'] as const
export type ChameleonIcon=typeof CHAMELEON_ICONS[number]
export type ChameleonParams={speed:number;pitch:number;formant:number;keepDuration:boolean;dynamicSpeed:boolean;dynamicDepth:number;ringHz:number;ringMix:number;lowHz:number;highHz:number;delayMs:number;delayMix:number;reverbMix:number;saturation:number;noise:number}
export type ChameleonEffect={id:string;name:string;icon:ChameleonIcon;order:number;enabled:boolean;unlockSeconds:15|30|45|60;version:number;params:ChameleonParams}
export type ChameleonPolicy={enabled:boolean;version:number;effects:ChameleonEffect[]}
const base:ChameleonParams={speed:1,pitch:0,formant:0,keepDuration:true,dynamicSpeed:false,dynamicDepth:0,ringHz:0,ringMix:0,lowHz:10000,highHz:55,delayMs:0,delayMix:0,reverbMix:0,saturation:0,noise:0}
function effect(id:string,name:string,icon:ChameleonIcon,order:number,unlockSeconds:ChameleonEffect['unlockSeconds'],params:Partial<ChameleonParams>,version=1):ChameleonEffect{return{id,name,icon,order,enabled:true,unlockSeconds,version,params:{...base,...params}}}
export const DEFAULT_CHAMELEON_POLICY:ChameleonPolicy={enabled:false,version:1,effects:[
 effect('original','原聲','mic',0,15,{}),
 effect('superman','超人','bolt',1,15,{speed:.93,pitch:-4.5,formant:-.23,keepDuration:false,lowHz:6500,saturation:.1}),
 effect('big-girl','大個女','music',2,15,{pitch:3.2,formant:.20,highHz:105,lowHz:8500}),
 effect('little-child','小孩不懂怕','child',3,30,{speed:1.30,pitch:6,formant:.30,keepDuration:false,highHz:145,lowHz:9000},2),
 effect('alien','阿怪','alien',4,30,{speed:1.70,pitch:4.2,formant:.18,keepDuration:false,dynamicSpeed:true,dynamicDepth:.025,ringHz:31,ringMix:.32,highHz:135,lowHz:7000,delayMs:35,delayMix:.10,saturation:.14},2),
 effect('cyborg','改造人','chip',5,45,{pitch:-1.5,formant:-.05,ringHz:87,ringMix:.53,highHz:170,lowHz:5500,delayMs:22,delayMix:.18,saturation:.24}),
 effect('spacewalk','太空漫遊','planet',6,45,{speed:.94,pitch:-.7,keepDuration:false,highHz:80,lowHz:7200,delayMs:180,delayMix:.20,reverbMix:.26}),
 effect('time-rewind','時光倒流','radio',7,60,{speed:.99,pitch:-.3,keepDuration:false,dynamicSpeed:true,dynamicDepth:.012,highHz:280,lowHz:3200,saturation:.18,noise:.0012})
]}
function record(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('CHAMELEON_CONFIG_INVALID');return v as Record<string,unknown>}
function num(v:unknown,min:number,max:number,integer=false):number{if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max||integer&&!Number.isSafeInteger(v))throw Error('CHAMELEON_CONFIG_INVALID');return v}
function bool(v:unknown):boolean{if(typeof v!=='boolean')throw Error('CHAMELEON_CONFIG_INVALID');return v}
export function parseChameleonParams(value:unknown):ChameleonParams{
 const p=record(value)
 return {speed:num(p.speed,.8,1.8),pitch:num(p.pitch,-8,10),formant:num(p.formant,-.35,.35),keepDuration:bool(p.keepDuration),dynamicSpeed:bool(p.dynamicSpeed),dynamicDepth:num(p.dynamicDepth,0,.035),ringHz:num(p.ringHz,0,160),ringMix:num(p.ringMix,0,.65),lowHz:num(p.lowHz,2000,10000),highHz:num(p.highHz,30,350),delayMs:num(p.delayMs,0,280),delayMix:num(p.delayMix,0,.32),reverbMix:num(p.reverbMix,0,.32),saturation:num(p.saturation,0,.4),noise:num(p.noise,0,.002)}
}
export function parseChameleonPolicy(value:unknown):ChameleonPolicy{
 const p=record(value)
 if(!Array.isArray(p.effects)||p.effects.length!==8)throw Error('CHAMELEON_CONFIG_INVALID')
 const known=new Set(DEFAULT_CHAMELEON_POLICY.effects.map(e=>e.id)),ids=new Set<string>(),orders=new Set<number>()
 const effects=p.effects.map(raw=>{
  const e=record(raw)
  if(typeof e.id!=='string'||!known.has(e.id)||ids.has(e.id)||typeof e.name!=='string'||!e.name.trim()||e.name!==e.name.trim()||e.name.length>12||e.name==='機械人'||typeof e.icon!=='string'||!(CHAMELEON_ICONS as readonly string[]).includes(e.icon))throw Error('CHAMELEON_CONFIG_INVALID')
  const order=num(e.order,0,7,true),unlockSeconds=num(e.unlockSeconds,15,60,true)
  if(orders.has(order)||![15,30,45,60].includes(unlockSeconds))throw Error('CHAMELEON_CONFIG_INVALID')
  ids.add(e.id);orders.add(order)
  const params=parseChameleonParams(e.params),version=num(e.version,1,2_000_000_000,true),enabled=bool(e.enabled)
  if(e.id==='original'&&(e.name!=='原聲'||!enabled||unlockSeconds!==15||JSON.stringify(params)!==JSON.stringify(base)))throw Error('CHAMELEON_CONFIG_INVALID')
  return{id:e.id,name:e.name,icon:e.icon as ChameleonIcon,order,enabled,unlockSeconds:unlockSeconds as ChameleonEffect['unlockSeconds'],version,params}
 })
 return {enabled:bool(p.enabled),version:num(p.version,1,2_000_000_000,true),effects:effects.sort((a,b)=>a.order-b.order)}
}
export function chameleonEffectUnlocked(effect:ChameleonEffect,historicalMax:number,admin:boolean){return effect.id==='original'||admin||historicalMax>=effect.unlockSeconds}
export function chameleonCanSelect(policy:ChameleonPolicy,id:string,version:number,permission:{seconds:number;historicalMaxSeconds:number;adminExempt:boolean}){
 if(![15,30,45,60].includes(permission.seconds)||!policy.enabled)return false
 const effect=policy.effects.find(e=>e.id===id)
 return !!effect&&effect.enabled&&effect.version===version&&chameleonEffectUnlocked(effect,permission.historicalMaxSeconds,permission.adminExempt)
}
/** Source must itself fit the actual permission. Slowing near the limit changes
 * effective speed instead of truncating speech. Very short sources never become
 * shorter than the existing 1-second minimum. */
export function planChameleonLength(sourceSamples:number,maxSeconds:number,p:ChameleonParams,rate=CHAMELEON_RATE){
 if(!Number.isSafeInteger(sourceSamples)||!Number.isSafeInteger(rate)||rate<8000||rate>48000||![15,30,45,60].includes(maxSeconds)||sourceSamples<rate||sourceSamples>maxSeconds*rate)throw Error('CHAMELEON_SOURCE_DURATION_INVALID')
 const desired=p.keepDuration?sourceSamples:Math.round(sourceSamples/p.speed)
 const samples=Math.min(maxSeconds*rate,Math.max(rate,desired))
 return {samples,durationMs:Math.ceil(samples*1000/rate),effectiveSpeed:sourceSamples/samples}
}