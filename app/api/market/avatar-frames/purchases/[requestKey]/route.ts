import { NextResponse } from 'next/server'
import { requireRequestUser } from '@/lib/security'
import { prisma } from '@/lib/prisma'
export async function GET(request:Request,{params}:{params:Promise<{requestKey:string}>}){
 const guard=await requireRequestUser(request);if(!guard.user)return guard.response
 const {requestKey}=await params
 if(!/^[a-zA-Z0-9_-]{8,100}$/.test(requestKey))return NextResponse.json({code:'INVALID_REQUEST_KEY'},{status:400})
 const exchange=await prisma.frameMarketExchange.findUnique({where:{buyerId_requestKey:{buyerId:guard.user.id,requestKey}}})
 return exchange?NextResponse.json({exchange},{headers:{'Cache-Control':'private, no-store',Vary:'Cookie, Authorization'}}):NextResponse.json({code:'PURCHASE_NOT_FOUND'},{status:404,headers:{'Cache-Control':'private, no-store',Vary:'Cookie, Authorization'}})
}
