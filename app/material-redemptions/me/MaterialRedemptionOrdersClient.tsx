'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import styles from '../material-studio.module.css'
import { RedemptionCodeHistory } from './RedemptionCodeHistory'

type Order = {
  id: string
  material: { title: string; coverImageUrl: string | null; redeemEndAt: string }
  quantity: number
  totalCost: number
  status: string
  statusLabel: string
  source: 'MANUAL' | 'ACTIVITY_REGISTRATION_AUTO'
  sourceLabel: string
  linkedActivity: { id: string; title: string; startsAt: string | null; endsAt: string | null } | null
  redemptionSourceLabel: string | null
  linkedRegistration: { id: string; status: string; checkInSource: string | null } | null
  redeemCode: string
  createdAt: string
}

const tabs = [{ key: '', label: '全部' }, { key: 'SUCCESS', label: '待核销' }, { key: 'REDEEMED', label: '已核销' }, { key: 'EXPIRED', label: '已过期' }, { key: 'REFUNDED', label: '已退款' }]

export function MaterialRedemptionOrdersClient({view='materials'}:{view?:'materials'|'codes'}) {
  const [status, setStatus] = useState('')
  const [orders, setOrders] = useState<Order[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if(view!=='materials')return
    const controller = new AbortController()
    setError('')
    setLoading(true)
    fetch(`/api/material-redemptions/me${status ? `?status=${status}` : ''}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json() as { orders?: Order[]; message?: string }
        if (!response.ok) throw new Error(data.message || '订单加载失败')
        if (!controller.signal.aborted) setOrders(data.orders || [])
      })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '订单加载失败') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [status, retry, view])

  return (
    <main className={'site-page-main ' + styles.page + ' ' + styles.narrow + ' ' + styles.ordersHub}>
      <header className={styles.redeemHeader}>
        <nav className={styles.redeemTop} aria-label="兑换入口"><Link href="/material-redemptions" className={styles.backLink}>← 物料列表</Link><div className={styles.redeemActions}><Link href="/material-redemptions/redeem">兑换码兑换</Link></div></nav>
        <h1>我的兑换</h1>
      </header>
      <nav className={styles.historyTabs} aria-label="兑换记录类型"><Link href="/material-redemptions/me" aria-current={view==='materials'?'page':undefined}>物料兑换</Link><Link href="/material-redemptions/me?tab=codes" aria-current={view==='codes'?'page':undefined}>兑换码记录</Link></nav>
      {view==='codes' ? <RedemptionCodeHistory /> : <>
      <nav className={styles.filters} aria-label="兑换订单状态">{tabs.map(tab => <button key={tab.key} type="button" aria-pressed={status===tab.key} onClick={()=>setStatus(tab.key)}>{tab.label}</button>)}</nav>
      {loading ? <p className={styles.state} role="status">正在加载兑换记录…</p> : null}
      {error ? <section className={styles.state} role="alert"><p>{error}</p><button className={styles.secondary} onClick={()=>setRetry(n=>n+1)}>重新加载</button></section> : null}
      {!loading&&!error&&!orders.length ? <p className={styles.state} role="status">当前分类还没有兑换订单。</p> : null}
      {!loading&&!error ? <section className={styles.orderList} aria-label="兑换记录">
        {orders.map(order => <Link key={order.id} href={'/material-redemptions/orders/'+order.id} className={styles.orderRow}>
          <span className={styles.orderCover}>{order.material.coverImageUrl ? <img src={order.material.coverImageUrl} alt="" loading="lazy" decoding="async" /> : <span aria-hidden="true">E</span>}</span>
          <div className={styles.orderInfo}>
            <h2>{order.material.title}</h2>
            <p>{order.sourceLabel} · {order.quantity} 件 · {order.source === 'ACTIVITY_REGISTRATION_AUTO' ? '活动报名费已包含' : '消耗 '+order.totalCost+' 挂号费'}</p>
            <p>兑换于 {new Date(order.createdAt).toLocaleString('zh-CN',{hour12:false,timeZone:'Asia/Shanghai'})}</p>
            {order.linkedActivity ? <p>关联活动：{order.linkedActivity.title}</p> : null}
            <p>{order.redemptionSourceLabel || '核销截止 '+new Date(order.material.redeemEndAt).toLocaleString('zh-CN',{hour12:false,timeZone:'Asia/Shanghai'})}</p>
          </div>
          <div className={styles.orderAction}><span className={styles.orderStatus} data-status={order.status}>{order.statusLabel}</span><span>{order.status === 'SUCCESS' ? '看核销凭证' : '看记录'} ↗</span></div>
        </Link>)}
      </section> : null}
      </>}
    </main>
  )
}
