'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ShareButton } from '@/components/share/ShareButton'
import { createMaterialShareCardData } from '@/lib/material-share-types'
import styles from './material-studio.module.css'

type Material = {
  id: string
  title: string
  description: string | null
  coverImageUrl: string | null
  cost: number
  stockRemaining: number
  stockTotal: number
  exchangeStartAt: string
  exchangeEndAt: string
  redeemEndAt: string
  state: string
  stateLabel: string
  redemptionRule: 'DEFAULT' | 'ACTIVITY_REGISTRATION_REQUIRED'
  linkedActivityId: string | null
  linkedActivity: { id: string; title: string; startsAt: string | null; endsAt: string | null; registrationFee: number } | null
  isActivityBound: boolean
  publishedAt: string | null
}

function formatCompactDate(value: string) {
  return new Date(value).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Shanghai',
  })
}

function displayStateLabel(material: Material) {
  if (material.stockRemaining < 1) return '已兑完'
  if (material.state === 'ACTIVE') return '兑换中'
  if (material.state === 'UPCOMING') return '即将开始'
  if (material.state === 'ENDED') return '已结束'
  return material.stateLabel
}

export function MaterialRedemptionsClient() {
  const [materials, setMaterials] = useState<Material[]>([])
  const [filter, setFilter] = useState<'ALL' | 'ACTIVE' | 'UPCOMING' | 'ENDED'>('ALL')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const abort = new AbortController()
    setError('')
    setLoading(true)
    fetch('/api/material-redemptions', { cache: 'no-store', signal: abort.signal })
      .then(async (response) => {
        const data = await response.json() as { materials?: Material[]; message?: string }
        if (!response.ok) throw new Error(data.message || '物料列表加载失败')
        if (!abort.signal.aborted) setMaterials(data.materials || [])
      })
      .catch((reason) => { if (!abort.signal.aborted) setError(reason instanceof Error ? reason.message : '物料列表加载失败') })
      .finally(() => { if (!abort.signal.aborted) setLoading(false) })
    return () => abort.abort()
  }, [retry])

  const visibleMaterials = materials.filter((material) => filter === 'ALL' || (filter === 'ACTIVE' && material.state === 'ACTIVE') || (filter === 'UPCOMING' && material.state === 'UPCOMING') || (filter === 'ENDED' && material.state === 'ENDED'))

  return (
    <main className={`site-page-main ${styles.page} ${styles.catalog}`}>
      <header className={styles.header}>
        <div><Link href="/" className={styles.backLink}>← 返回首页</Link><h1 className={styles.screenReader}>物料兑换</h1><p>私家E院官方物料 · 兑换与收藏</p></div>
        <nav aria-label="物料兑换快捷入口" className={styles.quickActions}>
          <Link href="/material-redemptions/redeem" className={styles.primary}>兑换码兑换</Link>
          <Link href="/material-redemptions/me" className={styles.secondary}>我的兑换</Link>
        </nav>
      </header>
      <nav className={styles.filters} aria-label="物料状态">
        {([['ALL', '全部'], ['ACTIVE', '兑换中'], ['UPCOMING', '即将开始'], ['ENDED', '已结束']] as const).map(([value, label]) =>
          <button key={value} type="button" onClick={() => setFilter(value)} aria-pressed={filter === value}>{label}</button>)}
      </nav>
      {error ? <section className={styles.state} role="alert"><p>{error}</p><button className={styles.secondary} type="button" onClick={() => setRetry(n => n + 1)}>重新加载</button></section> : null}
      {loading ? <p className={styles.screenReader} role="status">正在加载物料…</p> : null}
      {!loading && !error && !visibleMaterials.length ? <p className={styles.state} role="status">{materials.length ? '这个分类暂时没有物料。' : '暂时没有物料，下一份礼物见。'}</p> : null}
      <section className={styles.grid} aria-label="物料陈列" aria-busy={loading}>
        {loading ? Array.from({ length: 8 }, (_, index) => <div key={index} className={`${styles.card} ${styles.skeleton}`} aria-hidden="true"><div className={styles.cover} /><div className={styles.info}><i /><i /><i /></div><div className={styles.footer}><i /></div></div>) : !error ? visibleMaterials.map((material) => {
          const label = displayStateLabel(material)
          const cost = material.isActivityBound ? '报名后自动兑换' : material.cost === 0 ? '免费兑换' : <><strong>{material.cost}</strong> 挂号费</>
          const detailLabel = material.isActivityBound ? '查看活动条件' : '查看详情'
          return <article key={material.id} className={styles.card}>
            <Link href={`/material-redemptions/${material.id}`} className={styles.cardLink} aria-label={`${detailLabel}：${material.title}`}>
              <div className={styles.cover}>
                {material.coverImageUrl ? <img src={material.coverImageUrl} alt="" loading="lazy" decoding="async" /> : <span className={styles.placeholder} aria-hidden="true">E</span>}
              </div>
              <div className={styles.info}>
                <div className={styles.tags}><span data-state={label}>{label}</span>{material.isActivityBound ? <span>活动限定</span> : null}</div>
                <h2 title={material.title}>{material.title}</h2>
                <p className={styles.summary}>{material.isActivityBound && material.linkedActivity ? `需报名「${material.linkedActivity.title}」` : material.description?.trim() || ''}</p>
                <p className={styles.cost}>{cost}</p>
                <p className={styles.time}>{material.state === 'UPCOMING' ? `开始 ${formatCompactDate(material.exchangeStartAt)}` : material.isActivityBound ? `活动 ${formatCompactDate(material.exchangeStartAt)}` : `核销至 ${formatCompactDate(material.redeemEndAt)}`}</p>
                {material.stockRemaining > 0 && material.state === 'ACTIVE' ? <p className={styles.stock}>剩余 {material.stockRemaining} / {material.stockTotal}</p> : null}
              </div>
            </Link>
            <div className={styles.footer}>
              <span aria-hidden="true">{detailLabel} <span className={styles.arrow}>↗</span></span>
              <ShareButton data={createMaterialShareCardData(material)} label="分享" ariaLabel={`分享物料：${material.title}`} triggerClassName={styles.shareIcon} messageClassName={styles.shareMessage} />
            </div>
          </article>
        }) : null}
      </section>
    </main>
  )
}
