import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/security'
import { rankingParticipantsCsv,readAdminRankingParticipants,readAdminRankingStats } from '@/lib/pharmacy-ranking-admin'
import { rankingPage,readRankingHistoryTotal } from '@/lib/pharmacy-ranking-read'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
export async function GET(request:Request){
  if(process.env.ANGEL_GIFT_RANKING_READ_ENABLED!=='1')return NextResponse.json({ok:false,code:'RANKING_DISABLED'},{status:404,headers})
  const guard=await requireAdmin('angel_gift_manage',request);if(!guard.user)return guard.response
  const p=new URL(request.url).searchParams,view=p.get('view')??'stats',campaignId=p.get('campaignId'),kind=p.get('kind')??'ALL',page=rankingPage(p.get('page')),search=p.get('search')??''
  if(!['stats','participants','history','export'].includes(view)||!(kind==='ALL'||kind==='FORTUNE'||kind==='BLACK')||(campaignId!==null&&(!campaignId||campaignId.length>191))||search.length>64)return NextResponse.json({ok:false,code:'INVALID_RANKING_QUERY'},{status:400,headers})
  try{
    if(view==='history')return NextResponse.json({ok:true,data:await readRankingHistoryTotal(guard.user.id,kind==='BLACK'?'BLACK':'FORTUNE',page)},{headers})
    if(view==='stats'){
      const data=await readAdminRankingStats(campaignId)
      return NextResponse.json({ok:Boolean(data),data},{status:data?200:404,headers})
    }
    const data=await readAdminRankingParticipants({campaignId,kind,search,page,exportAll:view==='export'})
    if(!data)return NextResponse.json({ok:false,code:'RANKING_PERIOD_NOT_FOUND'},{status:404,headers})
    if(view==='export')return new Response(rankingParticipantsCsv(data.rows),{headers:{...headers,'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="angel-gift-ranking.csv"'}})
    return NextResponse.json({ok:true,data},{headers})
  }catch(error){
    if(error instanceof Error&&['RANKING_EXPORT_SELECT_PERIOD','RANKING_PERIOD_REQUIRED'].includes(error.message))return NextResponse.json({ok:false,code:error.message,message:'請先選擇具體期數，再查詢或完整匯出。'},{status:400,headers})
    console.error('[admin.angel-gift.ranking.read]',{name:error instanceof Error?error.name:'UNKNOWN'});return NextResponse.json({ok:false,code:'RANKING_ADMIN_UNAVAILABLE'},{status:503,headers})
  }
}
