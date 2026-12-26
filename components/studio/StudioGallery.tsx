'use client'

import Link from 'next/link'
import { useState } from 'react'
import { galleryPageNumbers, studioGalleryHref, STUDIO_GALLERY_PAGE_SIZE } from '@/lib/studio/gallery-pagination'
import { getVisibleStudioTools } from '@/lib/studio/tools'
import { STUDIO_GALLERY_RETURN_STORAGE_KEY } from '@/lib/studio/navigation'
import type { StudioGalleryProject, StudioGallerySort } from '@/lib/studio/types'
import { StudioProjectCover } from './StudioProjectCover'
import styles from './studio.module.css'

function formatDate(value: string) {
  try {
    return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(value))
  } catch {
    return '最近更新'
  }
}

function GalleryCard({ project, busy, onInteract }: Readonly<{ project: StudioGalleryProject; busy: string; onInteract: (project: StudioGalleryProject, kind: 'like' | 'favorite') => void }>) {
  const tool = getVisibleStudioTools().find((item) => item.slug === project.toolSlug)
  const likeCount = project.likeCount || 0
  const favoriteCount = project.favoriteCount || 0
  const downloadCount = project.downloadCount || 0
  const href = `/studio/project/${encodeURIComponent(project.id)}`
  return <article className={styles.galleryCard}>
    <Link href={href} className={styles.galleryCardLink} aria-label={`查看作品：${project.title}`} onClick={() => {
      try { window.sessionStorage.setItem(STUDIO_GALLERY_RETURN_STORAGE_KEY, JSON.stringify({ id: project.id, path: window.location.href })) } catch { /* storage may be unavailable */ }
    }}>
      <div className={styles.galleryThumb}><StudioProjectCover project={project} alt={`${project.title}作品封面`} imageClassName={styles.galleryThumbImage} patternClassName={styles.projectThumbPattern} patternCellClassName={styles.projectThumbCell} /></div>
      <div className={styles.galleryContent}>
        <div className={styles.galleryTopline}><strong className={styles.galleryTitle} title={project.title}>{project.title}</strong><span className={styles.galleryTool}>{tool?.name || project.toolSlug}</span></div>
        <p className={styles.galleryMeta}>作者：{project.author} · {formatDate(project.updatedAt)}</p>
        <div className={styles.galleryFacts}><span>{project.metadata?.width || '—'} × {project.metadata?.height || '—'}</span><span>{project.metadata?.totalBeads ?? '—'} 颗</span><span>{project.metadata?.colorCount ?? '—'} 色</span><span>↓ {downloadCount}</span></div>
      </div>
    </Link>
    <div className={styles.galleryActions}>
      <button type="button" className={`${styles.galleryInteraction} ${project.isLiked ? styles.galleryInteractionActive : ''}`} onClick={() => onInteract(project, 'like')} disabled={busy === `${project.id}:like`} aria-pressed={project.isLiked}>{project.isLiked ? '♥' : '♡'} {likeCount}</button>
      <button type="button" className={`${styles.galleryInteraction} ${project.isFavorited ? styles.galleryInteractionFavorite : ''}`} onClick={() => onInteract(project, 'favorite')} disabled={busy === `${project.id}:favorite`} aria-pressed={project.isFavorited}>{project.isFavorited ? '★' : '☆'} {favoriteCount}</button>
    </div>
  </article>
}

export function StudioGallery({ initialProjects, total, page, sort, toolSlug }: Readonly<{ initialProjects: StudioGalleryProject[]; total: number; page: number; sort: StudioGallerySort; toolSlug: string }>) {
  const [projects, setProjects] = useState(initialProjects)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState('')
  const lastPage = Math.max(1, Math.ceil(total / STUDIO_GALLERY_PAGE_SIZE))

  async function interact(project: StudioGalleryProject, kind: 'like' | 'favorite') {
    const key = `${project.id}:${kind}`
    if (busy) return
    setBusy(key)
    const active = kind === 'like' ? !project.isLiked : !project.isFavorited
    try {
      const response = await fetch(`/api/studio/projects/${encodeURIComponent(project.id)}/${kind}`, { method: active ? 'POST' : 'DELETE' })
      const body = await response.json().catch(() => null) as { message?: string; likeCount?: number; favoriteCount?: number; isLiked?: boolean; isFavorited?: boolean } | null
      if (response.status === 401) {
        setMessage(`登录后才能${kind === 'like' ? '点赞' : '收藏'}作品。`)
        return
      }
      if (!response.ok || !body) throw new Error(body?.message || '操作失败，请稍后重试。')
      setProjects((current) => current.map((item) => item.id === project.id ? { ...item, likeCount: body.likeCount ?? item.likeCount, favoriteCount: body.favoriteCount ?? item.favoriteCount, isLiked: body.isLiked, isFavorited: body.isFavorited } : item))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '网络暂时不可用，请稍后重试。')
    } finally {
      setBusy('')
    }
  }

  return <main className={styles.galleryPage}>
    <header className={styles.galleryIntro}>
      <div><span className={styles.sectionKicker}>public works / 04</span><h1 className={styles.galleryTitleLarge}>创作广场</h1><p className={styles.galleryIntroSub}>看看大家把喜欢的画面，做成了什么样子。</p></div>
      <Link href="/studio/beads" className={`${styles.actionButton} ${styles.actionButtonPrimary}`}>＋ 开始新创作</Link>
    </header>
    <div className={styles.galleryControls}>
      <div className={styles.galleryTabs} role="tablist" aria-label="创作广场排序">
        <Link prefetch={false} role="tab" aria-selected={sort === 'latest'} className={`${styles.filterButton} ${sort === 'latest' ? styles.filterActive : ''}`} href={studioGalleryHref('latest', toolSlug, 1)}>最新</Link>
        <Link prefetch={false} role="tab" aria-selected={sort === 'hot'} className={`${styles.filterButton} ${sort === 'hot' ? styles.filterActive : ''}`} href={studioGalleryHref('hot', toolSlug, 1)}>热门</Link>
      </div>
      <div className={styles.galleryFilters} role="tablist" aria-label="创作工具筛选">
        <Link prefetch={false} role="tab" aria-selected={toolSlug === 'all'} className={`${styles.filterButton} ${toolSlug === 'all' ? styles.filterActive : ''}`} href={studioGalleryHref(sort, null, 1)}>全部工具</Link>
        {getVisibleStudioTools().map((tool) => <Link key={tool.slug} prefetch={false} role="tab" aria-selected={toolSlug === tool.slug} className={`${styles.filterButton} ${toolSlug === tool.slug ? styles.filterActive : ''}`} href={studioGalleryHref(sort, tool.slug, 1)}>{tool.name}</Link>)}
      </div>
      <span className={styles.galleryCount}>{`${total} 件公开作品`}</span>
    </div>
    {message ? <p className={styles.notice} role="status">{message}</p> : null}
    {projects.length ? <div className={styles.galleryGrid}>{projects.map((project) => <GalleryCard key={project.id} project={project} busy={busy} onInteract={interact} />)}</div> : <div className={styles.emptyState}><p>暂时还没有公开作品</p><small>完成一张图纸并申请公开，就能出现在这里。</small><Link href="/studio/beads" className={`${styles.actionButton} ${styles.actionButtonPrimary}`} style={{ marginTop: 16 }}>开始制作</Link></div>}
    {lastPage > 1 ? <nav className={styles.galleryPagination} aria-label="创作广场分页">
      {page > 1 ? <Link prefetch={false} className={styles.filterButton} href={studioGalleryHref(sort, toolSlug, page - 1)}>上一页</Link> : <span className={styles.filterButton} aria-disabled="true">上一页</span>}
      {galleryPageNumbers(page, lastPage).map((number, index, numbers) => <span key={number} className={styles.galleryPageItem}>
        {index > 0 && number - numbers[index - 1] > 1 ? <span aria-hidden="true">…</span> : null}
        <Link prefetch={false} href={studioGalleryHref(sort, toolSlug, number)} aria-label={`第 ${number} 页`} aria-current={number === page ? 'page' : undefined} className={`${styles.filterButton} ${number === page ? styles.filterActive : ''}`}>{number}</Link>
      </span>)}
      {page < lastPage ? <Link prefetch={false} className={styles.filterButton} href={studioGalleryHref(sort, toolSlug, page + 1)}>下一页</Link> : <span className={styles.filterButton} aria-disabled="true">下一页</span>}
      <span className={styles.galleryPageStatus}>第 {page} / {lastPage} 页</span>
    </nav> : null}
  </main>
}
