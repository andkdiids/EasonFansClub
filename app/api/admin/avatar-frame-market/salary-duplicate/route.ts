import { NextResponse } from 'next/server'
import { readFrameJson } from '@/lib/studio/frame-request'
import { requireAdmin,rejectInvalidRequestOrigin } from '@/lib/security'
import { FrameMarketError } from '@/lib/avatar-frame-market'
import { setFrameSalaryInvalidDuplicate } from '@/lib/avatar-frame-creator-salary-duplicate'

const headers={'Cache-Control':'private, no-store'}
export async function POST(request:Request){
 const invalidOrigin=rejectInvalidRequestOrigin(request)
 if(invalidOrigin)return invalidOrigin
 const guard=await requireAdmin('avatar_frame_manage')
 if(!guard.user)return guard.response
 try{
  const data=await readFrameJson(request)
  const result=await setFrameSalaryInvalidDuplicate(guard.user.id,data)
  return NextResponse.json(result,{headers})
 }catch(error){
  const code=error instanceof FrameMarketError?error.code:'FRAME_SALARY_DUPLICATE_UPDATE_FAILED'
  return NextResponse.json({code,message:code==='FRAME_SALARY_BASELINE_NOT_READY'?'底薪资格记录还未初始化。':'未能修改底薪资格。'},{headers,status:error instanceof FrameMarketError?error.status:503})
 }
}
