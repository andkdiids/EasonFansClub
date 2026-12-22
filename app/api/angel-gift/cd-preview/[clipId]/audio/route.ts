import { cdLiveDelivery } from '@/lib/angel-gift-cd-live-delivery'
export const runtime='nodejs'
export const dynamic='force-dynamic'
async function handle(request:Request,{params}:{params:Promise<{clipId:string}>}){
  return cdLiveDelivery(request).stream(request,(await params).clipId)
}
export const GET=handle
export const HEAD=handle
