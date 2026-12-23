import { sweepExpiredActivityGifParts } from '@/lib/activity-gif-maintenance'
import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { sweepExpiredBadgeGifParts } from '@/lib/badge-gif-parts-maintenance'
export const runtime='nodejs'
export async function POST(request:Request){
  const secret=process.env.DAILY_JOB_SECRET?.trim(),provided=request.headers.get('x-daily-job-secret')?.trim()
  if(!secret)return NextResponse.json({code:'JOB_NOT_CONFIGURED'},{status:503})
  if(!provided||Buffer.byteLength(secret)!==Buffer.byteLength(provided)||!timingSafeEqual(Buffer.from(secret),Buffer.from(provided)))return NextResponse.json({code:'FORBIDDEN'},{status:403})
  try{return NextResponse.json({cleaned:await sweepExpiredBadgeGifParts(),activityCleaned:await sweepExpiredActivityGifParts()},{headers:{'Cache-Control':'no-store'}})}
  catch{return NextResponse.json({code:'MAINTENANCE_RETRY_NEEDED'},{status:503,headers:{'Cache-Control':'no-store'}})}
}
