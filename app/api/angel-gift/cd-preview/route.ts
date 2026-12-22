import { cdLiveDelivery } from '@/lib/angel-gift-cd-live-delivery'
export const runtime='nodejs'
export const dynamic='force-dynamic'
export async function POST(request:Request){return cdLiveDelivery(request).preflight(request)}
