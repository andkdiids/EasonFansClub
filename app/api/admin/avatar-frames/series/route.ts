import { NextResponse } from 'next/server'
import { requireAdmin, rejectInvalidRequestOrigin, sanitizeText } from '@/lib/security'
import { AvatarFrameSeriesError, configureAvatarFrameSeries, readAvatarFrameSeries } from '@/lib/avatar-frame-series'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie' }
const idPattern = /^[A-Za-z0-9_-]{1,191}$/
export async function GET(){
  const auth=await requireAdmin('avatar_frame_manage')
  if (!auth.user) return auth.response
  return NextResponse.json({ series: await readAvatarFrameSeries() }, { headers })
}
export async function POST(request: Request){
  const invalid=rejectInvalidRequestOrigin(request)
  if(invalid)return invalid
  const auth=await requireAdmin('avatar_frame_manage')
  if(!auth.user)return auth.response
  const body=await request.json().catch(()=>null)
  if(!body || typeof body!=='object' || Array.isArray(body) ||
    Object.keys(body).some(k=>!['seriesId','version','name','appendFrameIds'].includes(k)) ||
    typeof body.name!=='string' || !body.name.trim() || body.name.length>80 ||
    (body.seriesId!==undefined&&(typeof body.seriesId!=='string'||!idPattern.test(body.seriesId)||!Number.isSafeInteger(body.version)||body.version<1)) ||
    !Array.isArray(body.appendFrameIds)||body.appendFrameIds.length>100||body.appendFrameIds.some((id:unknown)=>typeof id!=='string'||!idPattern.test(id)))
    return NextResponse.json({code:'INVALID_SERIES'}, {status:400,headers})
  try {
    const series=await configureAvatarFrameSeries({seriesId:body.seriesId,version:body.version,name:sanitizeText(body.name,80),appendFrameIds:body.appendFrameIds})
    return NextResponse.json({series},{headers})
  } catch(error) {
    if(error instanceof AvatarFrameSeriesError)return NextResponse.json({code:error.code},{status:error.status,headers})
    console.error('[avatar-frame-series.configure.failed]')
    return NextResponse.json({code:'SERIES_SAVE_FAILED'},{status:503,headers})
  }
}
