import COS from 'cos-nodejs-sdk-v5'
import {readFile} from 'node:fs/promises'
import {putVerifiedCosFile} from '../../lib/verified-cos-file'
import {performance} from 'node:perf_hooks'
async function main(){
 const [mode,port,path,bytesValue]=process.argv.slice(2),bytes=Number(bytesValue)
 if(!['buffer','stream'].includes(mode)||!/^\d+$/.test(port)||Number(port)>65535||!Number.isSafeInteger(bytes)||bytes<1||bytes>128*1024*1024)throw Error('Invalid fixture input')
 const cos=new COS({SecretId:'fixture-only',SecretKey:'fixture-only',Domain:'127.0.0.1:'+port,Protocol:'http:',Timeout:120000,FollowRedirect:false})
 cos.on('before-send',(params:{url:string})=>{if(new URL(params.url).origin!=='http://127.0.0.1:'+port)throw Error('Refusing non-loopback benchmark request')})
 const address={Bucket:'fixture-123456789',Region:'ap-guangzhou',Key:mode+'.gif',ContentType:'image/gif',ACL:'public-read' as const,CacheControl:'public, max-age=31536000, immutable'}
 const baseline=process.memoryUsage().rss;let peak=baseline
 const sample=()=>{peak=Math.max(peak,process.memoryUsage().rss)}
 const timer=setInterval(sample,5);const start=performance.now()
 try{
  if(mode==='buffer'){
   const body=await readFile(path);sample()
   await cos.putObject({...address,Body:body,ContentLength:body.length})
   sample()
  }else await putVerifiedCosFile(cos,address,{path,bytes,signal:new AbortController().signal})
  sample()
  console.log(JSON.stringify({mode,bytes,elapsedMs:Math.round(performance.now()-start),baselineRss:baseline,peakRss:peak,peakDelta:peak-baseline,maxRssKiB:process.resourceUsage().maxRSS}))
 }finally{clearInterval(timer)}
}
main().catch(error=>{console.error(error);process.exitCode=1})
