// No environment fallback: only an explicitly attested broker may construct this issuer.
export const BUCKET = 'ecfc-assets-1306412725'
export const REGION = 'ap-guangzhou'
const TTL = 1800, REFRESH_MARGIN = 300


const failure = () => Error('GIF_CREDENTIAL_UNAVAILABLE')
const digits = x => typeof x === 'string' && /^\d{5,24}$/.test(x)
export function makeOfficialStsClient(sdk, credential) {
 const Client = (sdk.default ?? sdk).sts?.v20180813?.Client
 if(typeof Client !== 'function' || typeof Client.prototype.GetCallerIdentity !== 'function' ||
    typeof Client.prototype.GetFederationToken !== 'function')throw failure()
 return new Client({credential,region:REGION,profile:{httpProfile:{endpoint:'sts.tencentcloudapi.com',reqTimeout:3}}})
}
export function makeBroker({sts, attestation, now = () => Math.floor(Date.now()/1000)}) {
 const {owner, subaccount, sourceAttested} = attestation ?? {}
 if(sourceAttested!==true||!digits(owner)||!digits(subaccount)||owner===subaccount)throw failure()
 const root='qcs::cos:'+REGION+':uin/'+owner+':'+BUCKET+'/badge-gif/'
 function fixed(put,get,name){
  let cache,inflight
  const Policy=JSON.stringify({version:'2.0',statement:[
   {effect:'allow',action:['name/cos:PutObject'],resource:[root+put+'/*'],condition:{string_equal:{'cos:x-cos-acl':'private'}}},
   {effect:'allow',action:['name/cos:GetObject'],resource:[root+get+'/*']}
  ]})
  return async()=>{
   if(cache?.expiresAt>now()+REFRESH_MARGIN)return {...cache}
   if(!inflight)inflight=(async()=>{
    try{
     const who=await sts.GetCallerIdentity({})
     if(who?.Type!=='CAMUser'||who.AccountId!==owner||who.PrincipalId!==subaccount||
        who.UserId!==subaccount||who.Arn!=='qcs::cam:'+owner+':uin/'+subaccount)throw failure()
     const result=await sts.GetFederationToken({Name:name,Policy,DurationSeconds:TTL})
     const {TmpSecretId,TmpSecretKey,Token}=result.Credentials??{}
     const expiry=result.Expiration,check=now()
     if(!Number.isSafeInteger(expiry)||expiry<=check+REFRESH_MARGIN||expiry>check+TTL+30||
       ![TmpSecretId,TmpSecretKey,Token].every(x=>typeof x==='string'&&x.length>0))throw failure()
     return cache={secretId:TmpSecretId,secretKey:TmpSecretKey,token:Token,expiresAt:expiry}
    }catch{cache=undefined;throw failure()}
   })().finally(()=>{inflight=undefined})
   return {...await inflight}
  }
 }
 return Object.freeze({issueWeb:fixed('raw','ready','BadgeGifWeb'),issueWorker:fixed('ready','raw','BadgeGifWorker')})
}
