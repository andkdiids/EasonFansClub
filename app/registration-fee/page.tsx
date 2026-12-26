import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { getRegistrationFeeHistory, REGISTRATION_FEE_HISTORY_PAGE_SIZE } from '@/lib/registration-fee'
import { RegistrationFeeHistoryClient } from './RegistrationFeeHistoryClient'

export const dynamic = 'force-dynamic'

export default async function RegistrationFeeHistoryPage({searchParams}:{searchParams:Promise<{notice?:string;record?:string}>}) {
  const user = await getCurrentUser()
  if (!user) redirect('/login?redirect=%2Fregistration-fee')
  const params=await searchParams
  const data = await getRegistrationFeeHistory(user.id, {recordId:params.notice==='reward'?params.record:null, page: 1, pageSize: REGISTRATION_FEE_HISTORY_PAGE_SIZE })

  return <RegistrationFeeHistoryClient key={user.id} initialData={data} />
}
