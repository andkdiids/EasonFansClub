import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/security'
import { BadgeServiceError } from '@/lib/badge-service'
import { BadgeEditionConfigError, loadBadgeEdition, saveBadgeEdition } from '@/lib/badge-serial-admin'

type Context={params:Promise<{badgeId:string}>}
export const dynamic='force-dynamic'

export async function GET(_request:Request,ctx:Context){
  const guard=await requireAdmin('achievement_manage')
  if(!guard.user) return guard.response
  const {badgeId}=await ctx.params
  const result=await loadBadgeEdition(badgeId)
  return result ? NextResponse.json(result,{headers:{'Cache-Control':'private, no-store'}}) : NextResponse.json({message:'勋章不存在'},{status:404})
}

export async function PATCH(request:Request,ctx:Context){
  const guard=await requireAdmin('achievement_manage')
  if(!guard.user) return guard.response
  const {badgeId}=await ctx.params
  try{
    await saveBadgeEdition(badgeId,guard.user.id,await request.json().catch(()=>null))
    return NextResponse.json({ok:true})
  }catch(error){
    if(error instanceof BadgeEditionConfigError) return NextResponse.json({message:error.message},{status:400})
    if(error instanceof BadgeServiceError && error.code==='BADGE_NOT_FOUND') return NextResponse.json({message:'勋章不存在'},{status:404})
    console.error('[badge-serial-config]',error)
    return NextResponse.json({message:'收藏编号配置保存失败，请重试'},{status:500})
  }
}
