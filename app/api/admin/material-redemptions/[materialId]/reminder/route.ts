import { NextResponse } from 'next/server'
import { requireAdmin, rejectInvalidRequestOrigin } from '@/lib/security'
import { getAdminMaterialReminder, endAdminMaterialReminder, MaterialReminderError } from '@/lib/material-reminders'

export const dynamic='force-dynamic'
type Context={params:Promise<{materialId:string}>}
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
function errorResponse(error:unknown){
  if(error instanceof MaterialReminderError)return NextResponse.json({ok:false,code:error.code,message:error.message},{status:error.status,headers})
  console.error('[admin.material-reminder]',error instanceof Error?error.name:'unknown')
  return NextResponse.json({ok:false,message:'提醒统计暂不可用'},{status:503,headers})
}
export async function GET(_request:Request,context:Context){
  const guard=await requireAdmin('material_redemption_manage')
  if(!guard.user)return guard.response
  try{const {materialId}=await context.params;return NextResponse.json({ok:true,...await getAdminMaterialReminder(materialId)},{headers})}
  catch(error){return errorResponse(error)}
}
export async function POST(request:Request,context:Context){
  const origin=rejectInvalidRequestOrigin(request)
  if(origin)return origin
  const guard=await requireAdmin('material_redemption_manage')
  if(!guard.user)return guard.response
  const body=await request.json().catch(()=>null)
  if(!body||body.action!=='END_CURRENT_WINDOW')return NextResponse.json({ok:false,message:'提醒操作无效'},{status:400,headers})
  try{const {materialId}=await context.params;return NextResponse.json({ok:true,...await endAdminMaterialReminder(guard.user.id,materialId)},{headers})}
  catch(error){return errorResponse(error)}
}
