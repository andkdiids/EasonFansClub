'use client'

import { useState } from 'react'
import { AccountMediaImage } from '@/components/WebAccountMedia'

type CoverProject = Readonly<{
  physicalCoverImage?: string | null
  thumbnailUrl?: string | null
  toolSlug?: string
}>

type CoverProps = Readonly<{
  alt: string
  imageClassName: string
  patternClassName: string
  patternCellClassName: string
}>

export function StudioProjectCover({ project, ...props }: CoverProps & Readonly<{ project: CoverProject }>) {
  const physical = project.physicalCoverImage?.trim() || null
  const thumbnail = project.thumbnailUrl?.trim() || null
  // A newly saved asset version must be tried even if the previous URL failed.
  return <StudioProjectCoverImage key={JSON.stringify([physical, thumbnail])} physical={physical} thumbnail={thumbnail} pixels={project.toolSlug === 'beads'} {...props} />
}

function StudioProjectCoverImage({ physical, thumbnail, pixels, alt, imageClassName, patternClassName, patternCellClassName }: CoverProps & Readonly<{
  physical: string | null
  thumbnail: string | null
  pixels: boolean
}>) {
  const [failed, setFailed] = useState<string[]>([])
  const source = [physical, thumbnail].find((url): url is string => Boolean(url && !failed.includes(url)))
  if (source) {
    const isPixelThumbnail = pixels && source === thumbnail && source !== physical
    return <AccountMediaImage key={source} src={source} alt={alt} className={imageClassName} style={isPixelThumbnail ? { objectFit: 'contain', imageRendering: 'pixelated' } : pixels ? { objectFit: 'contain' } : undefined} loading="lazy" decoding="async" onError={() => setFailed((previous) => [...previous, source])} />
  }
  return <span className={patternClassName} aria-label={alt + '预览暂不可用'}>{Array.from({ length: 100 }, (_, index) => <i key={index} className={patternCellClassName} />)}</span>
}
