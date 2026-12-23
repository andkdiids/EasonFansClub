import { getDynamicImageConfig } from './dynamic-image-config-server'
import { ORDINARY_DYNAMIC_MODULES, type DynamicImageConfig } from './dynamic-image-config'
import { decideDynamicUpload, type DynamicImageActor, type DynamicImageModule, type DynamicUploadDecision, originalDynamicImageObject } from './dynamic-image-upload-policy'
import { validateBoundedDynamicGif } from './dynamic-image-original-validation'
import { checkDynamicGifLimits, reserveDynamicQuota, DynamicQuotaError, dynamicQuotaMessage } from './dynamic-image-quota'
type AuthDecision={decision:DynamicUploadDecision;config:DynamicImageConfig|null;admin:boolean}
export class DynamicUploadBoundaryError extends Error {
  constructor(public readonly code:string,public readonly status:number,message:string){super(message);this.name='DynamicUploadBoundaryError'}
}
export async function authorizeDynamicImageUpload(actor:DynamicImageActor,module:DynamicImageModule,detected:{format:string;animated:boolean},purpose?:'validated-concert-discussion'|'validated-post-composer'|'validated-forum-reply'):Promise<AuthDecision>{
  if(detected.format!=='gif'&&!detected.animated)return {decision:{action:'legacy-static'},config:null,admin:false}
  let config:DynamicImageConfig
  try{({config}=await getDynamicImageConfig())}catch{throw new DynamicUploadBoundaryError('DYNAMIC_CONFIG_UNAVAILABLE',503,'动态图片权限暂时无法确认，请稍后重试')}
  const admin=actor.role==='ADMIN'||actor.role==='SUPER_ADMIN'
  const scopedActor={id:actor.id,role:actor.role,groupIds:config.groups.filter(g=>g.userIds.includes(actor.id)).map(g=>g.id)}
  const ordinarySupported=(ORDINARY_DYNAMIC_MODULES as readonly string[]).includes(module)||(module==='comment'&&(purpose==='validated-concert-discussion'||purpose==='validated-forum-reply'))||(module==='post'&&purpose==='validated-post-composer')
  const policy=admin||ordinarySupported?config.policy:{...config.policy,ordinaryUploadsEnabled:false}
  return {decision:decideDynamicUpload(scopedActor,module,detected,policy),config,admin}
}
export async function withOriginalDynamicGif<T>(actor:DynamicImageActor,module:DynamicImageModule,directory:string,bytes:Buffer,auth:AuthDecision,
  upload:(original:ReturnType<typeof originalDynamicImageObject>,facts:Awaited<ReturnType<typeof validateBoundedDynamicGif>>)=>Promise<T>):Promise<T>{
  if(auth.decision.action!=='preserve-original'||!auth.config)throw new DynamicUploadBoundaryError('DYNAMIC_UPLOAD_FORBIDDEN',403,'当前账号未开放动态图片上传权限')
  const facts=await validateBoundedDynamicGif(bytes,module==='avatar-frame')
  let reservation:Awaited<ReturnType<typeof reserveDynamicQuota>>|undefined
  if(!auth.admin){
    try{
      const limits=auth.config.limits[module]
      checkDynamicGifLimits(facts,limits)
      reservation=await reserveDynamicQuota(actor.id,module,bytes.length,limits)
    }catch(error){
      if(error instanceof DynamicQuotaError)throw new DynamicUploadBoundaryError(error.code,error.status,dynamicQuotaMessage(error.code))
      throw new DynamicUploadBoundaryError('DYNAMIC_QUOTA_BUSY',503,dynamicQuotaMessage('DYNAMIC_QUOTA_BUSY'))
    }
  }
  try{return await upload(originalDynamicImageObject(directory,bytes,auth.decision),facts)}
  finally{await reservation?.release().catch(()=>{})}
}
