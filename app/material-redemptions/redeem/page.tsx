import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { RedemptionCodeClient } from './RedemptionCodeClient'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: '兑换码 · 还有什么可以送给你',
}

export default async function RedemptionCodePage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login?redirect=%2Fmaterial-redemptions%2Fredeem')
  return <RedemptionCodeClient />
}
