import { NextResponse } from 'next/server'
import { requireRequestUser } from '@/lib/security'
import { readOwnVoicePermission,VoicePermissionError } from '@/lib/voice-comment-permission'
import {chameleonPermissionView} from '@/lib/voice-chameleon-server'
import {prisma} from '@/lib/prisma'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
export async function GET(request:Request){
 if(process.env.VOICE_COMMENT_RUNTIME_ENABLED!=='1')return NextResponse.json({ok:false,code:'VOICE_COMMENT_DISABLED'},{status:404,headers})
 const guard=await requireRequestUser(request);if(!guard.user)return guard.response
 try{const data=await readOwnVoicePermission(guard.user.id);const chameleon=await chameleonPermissionView(prisma,data).catch(()=>({enabled:false,effects:[]}));return NextResponse.json({ok:true,data:{...data,chameleon}},{headers})}
 catch(error){if(error instanceof VoicePermissionError)return NextResponse.json({ok:false,code:error.code},{status:error.status,headers});console.error('[voice-comment.permission]',{name:error instanceof Error?error.name:'UNKNOWN'});return NextResponse.json({ok:false,code:'VOICE_PERMISSION_TEMPORARILY_UNAVAILABLE'},{status:503,headers})}
}
