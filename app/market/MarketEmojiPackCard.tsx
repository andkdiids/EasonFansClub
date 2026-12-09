import Image from 'next/image'
import Link from 'next/link'
import styles from './MarketEmojiPackCard.module.css'

type Props = { id:string; name:string; coverUrl:string|null; addedByCount:number; added:boolean; creator:{nickname:string}|null }

export function MarketEmojiPackCard({ id, name, coverUrl, addedByCount, added, creator }: Props) {
 const href = '/market/stickers/' + id
 const author = creator?.nickname || '官方'
 return <article className={styles.card} data-market-emoji-card>
  <Link href={href} className={styles.cover} aria-label={'查看' + name}>
   {coverUrl ? <Image unoptimized width={256} height={256} src={coverUrl} alt="" className={styles.art} loading="lazy"/> : <span aria-hidden="true">表情包</span>}
   <span className={styles.downloads} role="img" aria-label={'添加次数：' + addedByCount}>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4"/></svg>
    <span aria-hidden="true">{addedByCount}</span>
   </span>
   <div className={styles.titleOverlay}><h2 className={styles.title} title={name}>{name}</h2></div>
  </Link>
  <div className={styles.authorLine}><p className={styles.author} title={'表情包 · ' + author}>表情包 · {author}</p>{added ? <span className={styles.owned}>已拥有</span> : null}</div>
  <Link className={styles.action} href={href}>{added ? '查看表情包' : '查看并添加'}</Link>
 </article>
}
