import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { getMarketCatalog } from '@/lib/frame-market-catalog'
import { SafeAvatar } from '@/components/SafeAvatar'
import { OfficialFrameOffers } from './OfficialFrameOffers'
import { MarketEmojiPackCard } from './MarketEmojiPackCard'
import gridStyles from './MarketProductGrid.module.css'
export const dynamic='force-dynamic'
export const metadata={title:'跳蚤市场'}
export default async function MarketPage({searchParams}:{searchParams:Promise<{type?:string;q?:string;sort?:string;page?:string}>}){
 const user=await getCurrentUser();if(!user)redirect('/login?next=%2Fmarket')
 const query=await searchParams,pageNumber=Number(query.page||1)
 const catalog=await getMarketCatalog({userId:user.id,type:query.type,search:query.q,sort:query.sort,page:Number.isSafeInteger(pageNumber)&&pageNumber>0?pageNumber:1})
 const link=(patch:Record<string,string>)=>'/market?'+new URLSearchParams({type:catalog.type||'all',q:catalog.search,sort:catalog.sort,page:String(catalog.page),...patch}).toString()
 return <main className="mx-auto max-w-[1280px] space-y-3 px-3 py-4 sm:px-4 text-[var(--foreground)]">
  <header className="space-y-2 border-b border-current/20 pb-3">
   <p className="text-xs tracking-widest">私家E院 · 创作与收藏</p>
   <div className="flex items-center justify-between gap-3">
    <h1 className="min-w-0 text-2xl font-black sm:text-3xl">跳蚤市场</h1>
    <Link className="inline-flex min-h-10 shrink-0 items-center border px-3 text-sm font-semibold hover:bg-[var(--surface-elevated)] focus-visible:outline focus-visible:outline-2" href="/market/my">我的兑换</Link>
   </div>
   <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm"><Link href="/studio">前往贝多芬与我创作 →</Link><Link href="/profile/avatar-frames">头像框收藏馆</Link></div>
  </header>
  <nav className="flex flex-wrap gap-2" aria-label="商城分类">{[['all','全部'],['stickers','表情包'],['avatar-frames','头像框']].map(([type,label])=><Link key={type} aria-current={catalog.type===type?'page':undefined} className={`min-h-11 border px-4 py-2 ${catalog.type===type?'bg-[var(--foreground)] text-[var(--background)]':''}`} href={link({type,page:'1'})}>{label}</Link>)}</nav>
  <form className="flex flex-wrap gap-2" action="/market"><input type="hidden" name="type" value={catalog.type}/><label className="min-w-0 flex-1">搜索商品<input className="block w-full border bg-transparent p-2" name="q" maxLength={100} defaultValue={catalog.search} placeholder="商品名称或介绍"/></label><label>排序<select className="block min-h-11 border bg-transparent px-3" name="sort" defaultValue={catalog.sort}><option value="new">最新上架</option><option value="hot">兑换量</option></select></label><button className="min-h-11 self-end border px-4">搜索</button></form>
  {catalog.type !== "stickers" ? <OfficialFrameOffers userId={user.id} avatar={user.avatarUrl ?? null} nickname={user.nickname} search={catalog.search} /> : null}
  <p className="text-sm">共{catalog.total}件商品 · 第{catalog.page}页</p>
  <section className={`${gridStyles.catalogGrid} grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 min-[1440px]:grid-cols-7`} aria-label="商品列表">{catalog.items.map(item=>item.kind==='STICKER'?<MarketEmojiPackCard key={`STICKER:${item.id}`} {...item}/>:<article key={`AVATAR_FRAME:${item.id}`} className="flex min-w-0 flex-col gap-1.5 border border-current/15 bg-[var(--surface)] p-2">
   <Link href={`/market/avatar-frames/${item.id}`} className="relative flex aspect-square min-w-0 items-center justify-center bg-[var(--surface-subtle)]" aria-label={`查看${item.name}`}>
    <div className="aspect-square w-[46%] max-w-24"><SafeAvatar src={user.avatarUrl} name={user.nickname} frame={item.frame}/></div>
   </Link><h2 className="line-clamp-2 min-h-9 break-words text-sm font-bold leading-[1.125rem]">{item.name}</h2>
   <p className="text-xs">头像框 · {item.creator?.nickname||'官方'}</p>
   <p>{item.prices[30]}挂号费起 <span className="text-xs">· 30/60天</span></p><p className="text-xs">有效兑换{item.saleCount}次{item.ownership.equipped?' · 佩戴中':item.ownership.state==='PERMANENT'?' · 永久拥有':item.ownership.state==='EXPIRING'?' · 即将过期':item.ownership.state==='OWNED'?' · 已拥有':item.ownership.state==='EXPIRED'?' · 已过期':''}</p>
   <Link className="mt-auto flex min-h-9 items-center justify-center border px-1 py-1.5 text-center text-xs font-semibold" href={`/market/avatar-frames/${item.id}`}>{item.ownership.canPurchase?'试戴与兑换':'查看使用权'}</Link>
  </article>)}</section>
  {!catalog.items.length&&<p className="border border-dashed p-8 text-center">暂无符合条件的商品。</p>}
  <nav className="flex gap-4" aria-label="商城分页">{catalog.page>1&&<Link className="min-h-11 border px-4 py-2" href={link({page:String(catalog.page-1)})}>上一页</Link>}{catalog.page*catalog.pageSize<catalog.total&&<Link className="min-h-11 border px-4 py-2" href={link({page:String(catalog.page+1)})}>下一页</Link>}</nav>
 </main>
}
