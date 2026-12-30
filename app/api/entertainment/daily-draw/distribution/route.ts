import { NextResponse } from 'next/server'
import { requireRequestUser, unauthenticatedResponse } from '@/lib/security'
import { getDailyPrescriptionDistribution } from '@/lib/daily-prescription-distribution'
import { withDbTimeout } from '@/lib/db-timeout'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store',Vary:'Cookie, Authorization'}
export async function GET(request:Request){
  try{
    const guard=await requireRequestUser(request)
    if(!guard.user)return guard.response.status===401?unauthenticatedResponse('请先登录'):guard.response
    // A caller timeout leaves the actual singleflight read in place until it
    // settles. The aggregate is independent of the draw GET/POST paths.
    const data=await withDbTimeout('dailyPrescription.distribution',getDailyPrescriptionDistribution(),2500)
    return NextResponse.json({ok:true,data},{headers})
  }catch{
    return NextResponse.json({ok:false,error:'统计暂不可用'},{status:503,headers:{...headers,'Retry-After':'5'}})
  }
}
