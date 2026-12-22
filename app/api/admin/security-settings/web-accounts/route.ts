import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getWebAccountAdminConfig, parseWebAccountAdminConfig,saveWebAccountAdminConfig } from '@/lib/web-account-admin-config'
import { enforceApiRateLimit,rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'
import { isWebAccountRuntimeEnabled,isWebAccountSessionSupported } from '@/lib/web-account-runtime'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0'}
export async function GET(){
  const guard=await requireAdmin('account_security_manage')
  if(!guard.user)return guard.response
  return NextResponse.json({...await getWebAccountAdminConfig(),runtimeReady:isWebAccountSessionSupported(),enrollmentAvailable:isWebAccountRuntimeEnabled()},{headers})
}
export async function PUT(request:Request){
  const originError=rejectInvalidRequestOrigin(request)
  if(originError)return originError
  const guard=await requireAdmin('account_security_manage',request)
  if(!guard.user)return guard.response
  const limited=await enforceApiRateLimit(request,guard.user.id,{endpoint:'/api/admin/security-settings/web-accounts',ip:{limit:30,windowSeconds:60},user:{limit:10,windowSeconds:60}})
  if(limited)return limited
  const body=await request.json().catch(()=>null)
  const config=parseWebAccountAdminConfig(body?.config)
  if(!config||!(body?.revision===null||typeof body?.revision==='string'))return NextResponse.json({message:'多账号配置有误'},{status:400,headers})
  try{
    const saved=await prisma.$transaction(async tx=>{
      const before=await getWebAccountAdminConfig(tx)
      if(before.revision!==body.revision||!await saveWebAccountAdminConfig(tx,config,body.revision))return false
      await tx.adminAction.create({data:{adminId:guard.user.id,action:'UPDATE_SETTING',reason:'更新 Web 多账号配置',metadata:{before:before.config,after:config}}})
      return true
    })
    if(!saved)return NextResponse.json({message:'配置已由其他管理员更新，请刷新后重试'},{status:409,headers})
    return NextResponse.json({...await getWebAccountAdminConfig(),message:'已保存多账号配置'},{headers})
  }catch(error){
    if(error&&typeof error==='object'&&'code'in error&&error.code==='P2002')return NextResponse.json({message:'配置已被更新，请刷新后重试'},{status:409,headers})
    return NextResponse.json({message:'暂时无法保存配置'},{status:503,headers})
  }
}
