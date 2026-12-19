import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/security'
import { prisma } from '@/lib/prisma'
import { creatorRevenueOverview } from '@/lib/frame-creator-revenue-overview'

const headers={'Cache-Control':'private, no-store'}
export async function GET(){
 const guard=await requireAdmin('avatar_frame_manage')
 if(!guard.user)return guard.response
 try{return NextResponse.json(await creatorRevenueOverview(prisma),{headers})}
 catch{return NextResponse.json({code:'CREATOR_REVENUE_OVERVIEW_UNAVAILABLE'},{status:503,headers})}
}
