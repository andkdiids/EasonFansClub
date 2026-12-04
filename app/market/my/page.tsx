import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
export const dynamic='force-dynamic'
export default async function MyMarketExchanges({searchParams}:{searchParams:Promise<{page?:string}>}){
 const user=await getCurrentUser();if(!user)redirect('/login?redirect=%2Fmarket%2Fmy')
 const query=await searchParams,page=Math.min(100000,Math.max(1,Math.floor(Number(query.page)||1))),where={buyerId:user.id}
 const [rows,count]=await Promise.all([prisma.frameMarketExchange.findMany({where,skip:(page-1)*30,take:30,orderBy:[{confirmedAt:'desc'},{id:'desc'}],include:{Product:{select:{id:true,AvatarFrame:{select:{name:true}}}}}}),prisma.frameMarketExchange.count({where})])
 return <main className="mx-auto max-w-4xl space-y-5 p-4"><h1 className="text-2xl font-bold">我的兑换</h1><p><Link href="/market">跳蚤市场</Link> · <Link href="/profile/avatar-frames">头像框收藏馆</Link> · <Link href="/profile/stickers">我的表情包</Link></p><p>表情包沿用原有免费添加及使用记录。头像框交易记录永久保留，当前有效期请以收藏馆为准。</p>{rows.map(row=><article key={row.id} className="rounded-xl border p-4"><h2><Link href={'/market/avatar-frames/'+row.productId}>{row.Product.AvatarFrame.name}</Link></h2><p>{row.renewal?'续期':'兑换'} {row.durationDays}天 · {row.amount}挂号费</p><p>{row.confirmedAt.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})} · 本次到期 {row.expiresAt.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</p><p className="break-all text-xs">交易编号：{row.id}</p></article>)}{!rows.length&&<p>尚无头像框付费兑换。</p>}<nav className="flex gap-4">{page>1&&<Link href={'?page='+(page-1)}>上一页</Link>}<span>{page} / {Math.max(1,Math.ceil(count/30))}</span>{page*30<count&&<Link href={'?page='+(page+1)}>下一页</Link>}</nav></main>
}
