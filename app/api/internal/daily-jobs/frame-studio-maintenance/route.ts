import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { cleanupFrameAssets,recoverFrameApprovals } from '@/lib/studio/frame-maintenance'
export const runtime='nodejs'
export async function POST(request:Request){
 const configured=process.env.DAILY_JOB_SECRET?.trim(),provided=request.headers.get('x-daily-job-secret')?.trim()
 if(!configured)return NextResponse.json({code:'JOB_NOT_CONFIGURED'},{status:503})
 if(!provided||Buffer.byteLength(configured)!==Buffer.byteLength(provided)||!timingSafeEqual(Buffer.from(configured),Buffer.from(provided)))return NextResponse.json({code:'FORBIDDEN'},{status:403})
 try{const approvals=await recoverFrameApprovals(),assets=await cleanupFrameAssets({apply:true});const pending=approvals.some(r=>r.status==='RETRY_PENDING'||r.status==='REVIEWER_AUTHORIZATION_REQUIRED')||assets.some(r=>r.status==='RETRY_PENDING');return NextResponse.json({approvals,assets},{status:pending?503:200,headers:{'Cache-Control':'no-store'}})}catch{return NextResponse.json({code:'MAINTENANCE_RETRY_NEEDED'},{status:503})}
}
