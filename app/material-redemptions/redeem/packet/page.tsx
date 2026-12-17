import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import PacketClient from './PacketClient'
import PacketReceiptPilotClient from './PacketReceiptPilotClient'
import { packetViewerScope } from '@/lib/redemption-packet-receipt'
import { packetReceiptPilotEnabled } from '@/lib/redemption-packet-receipt-pilot'

export const dynamic = 'force-dynamic'
export const metadata={title:'口令红包 · 私家E院'}

export default async function PacketPage(){
 const user = await getCurrentUser()
 if(!user) redirect('/login?redirect=%2Fmaterial-redemptions%2Fredeem%2Fpacket')
 return packetReceiptPilotEnabled(user.id) ? <PacketReceiptPilotClient viewerScope={packetViewerScope(user.id)}/> : <PacketClient/>
}
