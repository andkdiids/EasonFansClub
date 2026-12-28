'use client'

import Link from 'next/link'
import { useState } from 'react'
import styles from './AdminHomeSurface.module.css'

export type AdminNavigationItem = {
  href: string
  title: string
  desc: string
}

export type AdminNavigationGroup = {
  title: string
  desc: string
  area: 'operations' | 'management'
  items: readonly AdminNavigationItem[]
}

const areas = [
  { key: 'operations', title: '运营与审核', desc: '按业务分类进入日常运营和审核功能。' },
  { key: 'management', title: '敏感管理', desc: '超级管理员及已有相应权限的管理员可见。' },
] as const

export function AdminHomeSurface({
  groups,
  title = '管理后台',
}: Readonly<{
  groups: readonly AdminNavigationGroup[]
  title?: string
}>) {
  const [query, setQuery] = useState('')
  const normalized = query.trim().toLocaleLowerCase()
  const filtered = groups.map(group => ({
    ...group,
    items: group.items.filter(item => !normalized || [group.title, item.title, item.desc, item.href]
      .some(value => value.toLocaleLowerCase().includes(normalized))),
  })).filter(group => group.items.length > 0)
  const count = filtered.reduce((sum, group) => sum + group.items.length, 0)

  return <div className={`admin-home-surface ${styles.surface}`}>
    <header className={styles.header}>
      <div><h1>{title}</h1><p>按功能分类，快速进入已有权限的管理页面。</p></div>
      <label className={styles.search}><span>搜索后台功能</span><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="例如：语音审核、头像框、挂号费" /></label>
      <span className={styles.count} aria-live="polite">{count} 项功能</span>
    </header>
    {areas.map(area => {
      const items = filtered.filter(group => group.area === area.key)
      if (!items.length) return null
      return <section className={styles.area} key={area.key} aria-label={area.title}>
        <div className={styles.areaHeader}><h2>{area.title}</h2><p>{area.desc}</p></div>
        <div className={styles.grid}>
          {items.map(group => (
            <details key={group.title} className={styles.group} open={normalized ? true : undefined}>
              <summary className={styles.summary}>
                <div className={styles.groupCopy}><h3>{group.title}</h3><p>{group.desc}</p></div>
                <span className={styles.groupCount}>{group.items.length}</span>
                <span className={styles.chevron} aria-hidden="true">⌄</span>
              </summary>
              <nav className={styles.links} aria-label={`${group.title}子菜单`}>
                {group.items.map(item => (
                  <Link key={`${item.href}-${item.title}`} href={item.href} className={styles.link}>
                    <span><strong>{item.title}</strong><small>{item.desc}</small></span><i aria-hidden="true">›</i>
                  </Link>
                ))}
              </nav>
            </details>
          ))}
        </div>
      </section>
    })}
    {!count ? <p className={styles.empty}>没有找到符合条件的功能。</p> : null}
  </div>
}
