import {inspectPrelaunchVoiceHistory,preparePrelaunchVoiceHistoryBatch} from '../lib/voice-comment-permission'
import {prisma} from '../lib/prisma'

async function main(){
 const mode=process.argv[2]
 if(mode==='status'){console.info(JSON.stringify(await inspectPrelaunchVoiceHistory()));return}
 if(mode!=='apply')throw Error('VOICE_HISTORY_COMMAND_INVALID')
 const n=Number(process.env.VOICE_HISTORY_BATCH_SIZE||25)
 const result=await preparePrelaunchVoiceHistoryBatch(n)
 console.info(JSON.stringify({mode,...result}))
}
main().catch((error:unknown)=>{
 console.error('[voice-history.failed]',{code:error&&typeof error==='object'&&'code' in error?String(error.code):'VOICE_HISTORY_FAILED'})
 process.exitCode=1
}).finally(()=>prisma.$disconnect())
