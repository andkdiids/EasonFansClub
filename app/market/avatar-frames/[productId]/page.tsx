import Link from 'next/link'
import { notFound,redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { getPublicFrameProducts } from '@/lib/frame-market-catalog'
import { SafeAvatar } from '@/components/SafeAvatar'
import { FramePurchasePanel } from '@/components/market/FramePurchasePanel'
import { formatUid } from '@/lib/uid'
export const dynamic='force-dynamic'
export default async function FrameProductPage({params}:{params:Promise<{productId:string}>}){
 const user=await getCurrentUser();if(!user)redirect('/login?next=%2Fmarket')
 const {productId}=await params,product=(await getPublicFrameProducts([productId],user.id))[0];if(!product)notFound()
 return <main className="mx-auto max-w-5xl space-y-6 p-4 text-slate-950 dark:text-slate-100"><Link href="/market?type=avatar-frames">← 跳蚤市场 · 头像框</Link><h1 className="text-3xl font-black">{product.name}</h1><div className="grid gap-6 md:grid-cols-2"><section className="flex min-h-72 items-center justify-center border border-current/20 bg-slate-50 p-10 dark:bg-slate-900"><div className="h-40 w-40"><SafeAvatar src={user.avatarUrl} name={user.nickname} frame={product.frame}/></div></section><section className="space-y-3"><p>{product.description||'创作者尚未填写作品介绍。'}</p><p>创作者：<Link className="underline" href={`/user/${formatUid(product.creator.uid)}`}>{product.creator.nickname}</Link></p><p>累计有效兑换：{product.saleCount}次</p><p>上架：{new Date(product.listedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</p><p>使用当前头像试戴，不会修改原头像或自动佩戴。</p><div className="flex flex-wrap items-end gap-8 p-5">{[36,48,64,96].map(size=><div key={size}><div style={{width:size,height:size}}><SafeAvatar src={user.avatarUrl} name={user.nickname} frame={product.frame}/></div><small>{size}px</small></div>)}</div></section></div><FramePurchasePanel product={product} viewerUid={user.uid}/><p><Link href="/profile/avatar-frames">打开现有头像框收藏馆 →</Link></p></main>
}
