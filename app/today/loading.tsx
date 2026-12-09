import { DecorationSlot } from '@/components/decorations/DecorationSlot'
import styles from './todayArchive.module.css'

export default function LoadingToday() {
  return <main className={styles.archive} aria-busy="true"><header className={styles.masthead}><div className={styles.intro}><h1>历史上的今天</h1></div></header><div className={styles.records + " sd-anchor"} role="status"><DecorationSlot name="loading" /><div className={styles.event + ' ' + styles.skeleton}>正在读取今日档案…</div></div></main>
}
