import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { parseDynamicImageConfig } from '@/lib/dynamic-image-config'
import { getDynamicImageConfig, saveDynamicImageConfig } from '@/lib/dynamic-image-config-server'
import { requireAdmin, rejectInvalidRequestOrigin, enforceApiRateLimit } from '@/lib/security'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0'}
export async function GET(){
  const guard=await requireAdmin('site_config_manage')
  if(!guard.user)return guard.response
  try{return NextResponse.json(await getDynamicImageConfig(),{headers})}
  catch{return NextResponse.json({message:'暂时无法读取动态图片设置'},{status:503,headers})}
}
export async function PUT(request:Request){
  const origin=rejectInvalidRequestOrigin(request)
  if(origin)return origin
  const guard=await requireAdmin('site_config_manage',request)
  if(!guard.user)return guard.response
  const limited=await enforceApiRateLimit(request,guard.user.id,{endpoint:'/api/admin/dynamic-image-settings',ip:{limit:30,windowSeconds:60},user:{limit:10,windowSeconds:60}})
  if(limited)return limited
  const body=await request.json().catch(()=>null)
  const config=parseDynamicImageConfig(body?.config)
  if(!config||!(body?.revision===null||typeof body?.revision==='string'))return NextResponse.json({message:'动态图片设置无效，请检查权限组和限制参数'},{status:400,headers})
  try{
    const saved=await prisma.$transaction(async tx=>{
      const previous=await getDynamicImageConfig(tx)
      if(previous.revision!==body.revision||!await saveDynamicImageConfig(tx,config,body.revision))return false
      await tx.adminAction.create({data:{adminId:guard.user.id,action:'UPDATE_SETTING',reason:'更新动态图片上传权限和配额',metadata:{
        previousRevision:previous.revision,enabled:config.policy.enabled,ordinaryUploadsEnabled:config.policy.ordinaryUploadsEnabled,
        changedModules:config.policy.grants.map(g=>g.module),groupCount:config.groups.length,
      }}})
      return true
    })
    if(!saved)return NextResponse.json({message:'设置已被其他管理员更新，请刷新后重试'},{status:409,headers})
    return NextResponse.json({...await getDynamicImageConfig(),message:'动态图片设置已保存'},{headers})
  }catch(error){
    if(error&&typeof error==='object'&&'code'in error&&error.code==='P2002')return NextResponse.json({message:'设置已被更新，请刷新后重试'},{status:409,headers})
    return NextResponse.json({message:'暂时无法保存动态图片设置'},{status:503,headers})
  }
}
