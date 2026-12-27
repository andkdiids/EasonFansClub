import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireAdminPage } from '@/components/AdminAccess'
import { RankingAdminClient } from './RankingAdminClient'
import styles from '../angelGiftAdmin.module.css'

export const dynamic='force-dynamic'
export default async function RankingAdminPage(){
  await requireAdminPage('/admin/angel-gift/ranking','angel_gift_manage')
  if(process.env.ANGEL_GIFT_RANKING_READ_ENABLED!=='1')notFound()
  return <main className={styles.page}><header className={styles.header}><Link href="/admin/angel-gift" className="text-sm font-semibold">← 返回天使的禮物</Link><h1 className={styles.pageTitle}>數據統計</h1><p className="text-sm text-slate-600 dark:text-slate-300">執藥流水 · 收藏 · 歷史榜單</p></header><RankingAdminClient/></main>
}
