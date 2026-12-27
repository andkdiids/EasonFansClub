import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { AngelGiftRankingPanel } from '@/components/AngelGiftRankingPanel'
export const dynamic='force-dynamic'
export const metadata:Metadata={title:'執藥風雲榜 | 私家E院'}
export default async function RankingPage({searchParams}:{searchParams:Promise<{scope?:string;campaignId?:string}>}){
  if(process.env.ANGEL_GIFT_RANKING_READ_ENABLED!=='1')notFound()
  const user=await getCurrentUser();if(!user)redirect('/login?redirect=%2Fangel-gift%2Franking')
  const query=await searchParams
  return <AngelGiftRankingPanel initialScope={query.scope==='archive'?'archive':'current'} initialCampaignId={query.campaignId}/>
}
