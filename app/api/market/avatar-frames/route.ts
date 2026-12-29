import { NextResponse } from 'next/server'
import { requireRequestUser } from '@/lib/security'
import { getMarketCatalog } from '@/lib/frame-market-catalog'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, Authorization' }
export async function GET(request: Request) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const query = new URL(request.url).searchParams
  const [catalog, viewer] = await Promise.all([
    getMarketCatalog({userId:guard.user.id,type:'avatar-frames',search:query.get('search') ?? '',sort:query.get('sort') ?? '',page:Number(query.get('page') ?? '1')}),
    prisma.user.findUnique({where:{id:guard.user.id},select:{points:true}}),
  ])
  if (!viewer) return NextResponse.json({code:'AUTH_REQUIRED'},{status:401,headers})
  return NextResponse.json({...catalog,items:catalog.items.filter(item=>item.kind==='AVATAR_FRAME'),balance:viewer.points},{headers})
}
