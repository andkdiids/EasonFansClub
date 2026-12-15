import Link from 'next/link'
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
  return <><nav aria-label="兑换方式" className="mx-auto max-w-3xl px-4 pt-4"><Link className="inline-flex min-h-11 items-center rounded-xl border px-4 font-bold" href="/material-redemptions/redeem/packet">新年口令红包 ›</Link></nav><RedemptionCodeClient /></>
}
