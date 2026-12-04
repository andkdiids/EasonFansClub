'use client'

import styles from './todayArchive.module.css'

export default function TodayError({ reset }: { reset: () => void }) {
  return <main className={styles.archive}><header className={styles.masthead}><div className={styles.intro}><h1>历史上的今天</h1></div></header><section role="alert" className={styles.empty}><h3>暂时无法读取档案</h3><p>请检查网络后重试。档案资料没有因此改变。</p><button type="button" className={styles.secondary} onClick={reset}>重试</button></section></main>
}
