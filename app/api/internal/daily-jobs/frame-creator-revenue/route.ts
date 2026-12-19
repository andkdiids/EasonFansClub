import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { settleDueFrameRevenue } from '@/lib/avatar-frame-settlement'
import { runFrameCreatorSalaryJob } from '@/lib/avatar-frame-creator-salary-job'
export const runtime='nodejs'
export async function POST(request:Request){
 const configured=process.env.DAILY_JOB_SECRET?.trim(),provided=request.headers.get('x-daily-job-secret')?.trim()
 if(!configured)return NextResponse.json({code:'JOB_NOT_CONFIGURED'},{status:503})
 if(!provided||Buffer.byteLength(configured)!==Buffer.byteLength(provided)||!timingSafeEqual(Buffer.from(configured),Buffer.from(provided)))return NextResponse.json({code:'FORBIDDEN'},{status:403})
 try{const results=await settleDueFrameRevenue();const salary=await runFrameCreatorSalaryJob();const failed=results.filter(r=>r.result==='FAIL').length+salary.failed;return NextResponse.json({jobKey:'frame-creator-revenue',results,salary,failed},{status:failed?503:200,headers:{'Cache-Control':'no-store'}})}catch{return NextResponse.json({code:'JOB_FAILED'},{status:503})}
}
