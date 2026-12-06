import type { CSSProperties } from 'react'
import { formatTextCoverDate, textCoverForPost, textCoverTitleLayout } from '@/lib/text-post-artistic-cover'

type ArtisticTextPostCoverProps = {
  postId: string
  title: string
  publishedAt?: string | Date | null
  priority?: boolean
}

export function ArtisticTextPostCover({ postId, title, publishedAt, priority = false }: ArtisticTextPostCoverProps) {
  const [template, family, paper, ink, preferred] = textCoverForPost(postId)
  const { layout, scale } = textCoverTitleLayout(title, preferred)
  const date = formatTextCoverDate(publishedAt)
  const palette = { '--art-post-paper': paper, '--art-post-ink': ink } as CSSProperties
  return (
    <span className="art-post-cover" data-template={template} data-family={family} data-layout={layout} data-scale={scale} style={palette}>
      {/* Fixed-size local vector art is reused directly; no per-post generation or Next optimization. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="art-post-cover-art" aria-hidden="true" alt="" src={'/text-covers/v1/' + template + '.svg'}
        width={360} height={480} loading={priority ? 'eager' : 'lazy'} decoding="async" fetchPriority={priority ? 'high' : 'auto'} />
      <span className="art-post-cover-brand"><span>私家E院</span><span>ECFC</span></span>
      <span className="art-post-cover-title-zone"><span className="art-post-cover-title" dir="auto" title={title}>{title}</span></span>
      {date ? <time className="art-post-cover-date" dateTime={typeof publishedAt === 'string' ? publishedAt : publishedAt?.toISOString()}>{date}</time> : null}
    </span>
  )
}
