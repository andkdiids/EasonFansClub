import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { MaterialRedemptionOrdersClient } from './MaterialRedemptionOrdersClient'

export const dynamic = 'force-dynamic'

export default async function MaterialRedemptionOrdersPage({searchParams}:{searchParams:Promise<{tab?:string|string[]}>}) {
  const query=await searchParams
  const view=query.tab==='codes'?'codes':'materials'
  const user = await getCurrentUser()
  if (!user) redirect('/login?redirect='+encodeURIComponent('/material-redemptions/me'+(view==='codes'?'?tab=codes':'')))
  return <MaterialRedemptionOrdersClient view={view} />
}
