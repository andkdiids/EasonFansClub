import { NextResponse } from 'next/server'
import { requireRequestUser } from '@/lib/security'
import { rankingPage, readRankingArchive, readRankingBoard, readRankingHistoryTotal, readRankingSummary } from '@/lib/pharmacy-ranking-read'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
export async function GET(request:Request){
  if(process.env.ANGEL_GIFT_RANKING_READ_ENABLED!=='1')return NextResponse.json({ok:false,code:'RANKING_DISABLED'},{status:404,headers})
  const guard=await requireRequestUser(request)
  if(!guard.user)return guard.response
  const params=new URL(request.url).searchParams
  const scope=params.get('scope')??'period',kind=params.get('kind')??'FORTUNE',campaignId=params.get('campaignId'),page=rankingPage(params.get('page'))
  if(!['period','history','archive','summary'].includes(scope)||!(kind==='FORTUNE'||kind==='BLACK')||(campaignId!==null&&(!campaignId||campaignId.length>191)))return NextResponse.json({ok:false,code:'INVALID_RANKING_QUERY'},{status:400,headers})
  try{
    const data=scope==='summary'?await readRankingSummary(guard.user.id,campaignId):scope==='archive'?await readRankingArchive(guard.user.id,page,campaignId):scope==='history'?await readRankingHistoryTotal(guard.user.id,kind,page):await readRankingBoard(guard.user.id,{campaignId,kind,page})
    if(!data)return NextResponse.json({ok:false,code:'RANKING_PERIOD_NOT_FOUND'},{status:404,headers})
    return NextResponse.json({ok:true,data},{headers})
  }catch(error){console.error('[angel-gift.ranking.read]',{name:error instanceof Error?error.name:'UNKNOWN'});return NextResponse.json({ok:false,code:'RANKING_TEMPORARILY_UNAVAILABLE'},{status:503,headers})}
}
