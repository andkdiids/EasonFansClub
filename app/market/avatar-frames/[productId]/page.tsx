import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { getPublicFrameProducts } from '@/lib/frame-market-catalog'
import { FrameProductDetails } from '@/components/market/FrameProductDetails'

export const dynamic='force-dynamic'
export default async function FrameProductPage({params}:{params:Promise<{productId:string}>}){
 const user=await getCurrentUser();if(!user)redirect('/login?next=%2Fmarket')
 const {productId}=await params,product=(await getPublicFrameProducts([productId],user.id))[0];if(!product)notFound()
 return <main className="mx-auto max-w-md space-y-3 p-4 text-[var(--foreground)]">
  <Link href="/market?type=avatar-frames">← 跳蚤市场 · 头像框</Link>
  <article className="rounded-xl border border-current/15 bg-[var(--surface)]">
   <FrameProductDetails product={product} viewerUid={user.uid} avatar={user.avatarUrl} nickname={user.nickname}/>
  </article>
 </main>
}
