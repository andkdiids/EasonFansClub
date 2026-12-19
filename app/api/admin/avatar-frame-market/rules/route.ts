import { NextResponse } from 'next/server'
import { requireAdmin,rejectInvalidRequestOrigin } from '@/lib/security'
import { readFrameJson } from '@/lib/studio/frame-request'
import { createFrameMarketRule, scheduleFrameCreatorCommissionV2 } from '@/lib/frame-market-admin'
import { FrameMarketError } from '@/lib/avatar-frame-market'
export async function POST(request:Request){
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireAdmin('avatar_frame_manage');if(!guard.user)return guard.response
 try{const body=await readFrameJson(request);const rule=body.preset==='CREATOR_REVENUE_V2'?await scheduleFrameCreatorCommissionV2(guard.user.id,body):await createFrameMarketRule(guard.user.id,body);return NextResponse.json({rule:{...rule,monthlyCapUnits:String(rule.monthlyCapUnits)}},{headers:{'Cache-Control':'no-store'}})}catch(error){return NextResponse.json({code:error instanceof FrameMarketError?error.code:'RULE_SAVE_FAILED',message:'配置未保存，请检查参数、版本及未来生效时间；已有交易不变。'},{status:error instanceof FrameMarketError?error.status:503})}
}
