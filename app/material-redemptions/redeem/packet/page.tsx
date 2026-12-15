import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import PacketClient from './PacketClient'

export const dynamic = 'force-dynamic'
export const metadata={title:'口令红包 · 私家E院'}

export default async function PacketPage(){
 if(!await getCurrentUser()) redirect('/login?redirect=%2Fmaterial-redemptions%2Fredeem%2Fpacket')
 return <PacketClient/>
}
