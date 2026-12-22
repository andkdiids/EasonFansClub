import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import PacketClient from './PacketClient'
import { ordinaryReceiptPilotEnabled, ordinaryReceiptViewerScope } from '@/lib/redemption-packet-ordinary-receipt'

export const dynamic = 'force-dynamic'
export const metadata={title:'口令红包 · 私家E院'}

export default async function PacketPage(){
 const user=await getCurrentUser()
 if(!user) redirect('/login?redirect=%2Fmaterial-redemptions%2Fredeem%2Fpacket')
 return <PacketClient viewerId={user.id} viewerScope={ordinaryReceiptPilotEnabled(user.id)?ordinaryReceiptViewerScope(user.id):undefined}/>
}
