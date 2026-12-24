'use client'

import { useEffect, useState, type ImgHTMLAttributes, type ReactNode } from 'react'
import { AccountMediaImage } from '@/components/WebAccountMedia'
import { isStaticPostCoverUrl } from '@/lib/post-media-cover'

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'onError'> & {
  candidates: readonly (string | null | undefined)[]
  fallback: ReactNode
  onExhausted?: () => void
}

function BoundedPostCover({ candidates, fallback, onExhausted, ...imageProps }: Props & { candidates: readonly string[] }) {
  const [index, setIndex] = useState(0)
  const [retried, setRetried] = useState(false)
  const candidate = candidates[index]
  useEffect(() => {
    if (candidate || retried) return
    // Retry once on restored network, not on every authorization or image error.
    const online = () => {
      setRetried(true)
      setIndex(0)
    }
    window.addEventListener('online', online, { once: true })
    return () => window.removeEventListener('online', online)
  }, [candidate, retried])
  if (!candidate) return <>{fallback}</>
  return <AccountMediaImage
    {...imageProps}
    src={candidate}
    onError={() => {
      if (index + 1 >= candidates.length) onExhausted?.()
      setIndex(current => current === index ? Math.min(current + 1, candidates.length) : current)
    }}
  />
}

/** One static request at a time: exact current-account scope, bounded fallback
 * and no native broken-image icon or eager video downloading. */
export function PostMediaCoverImage(props: Props) {
  const candidates = [...new Set(props.candidates.filter(isStaticPostCoverUrl))]
  return <BoundedPostCover key={JSON.stringify(candidates)} {...props} candidates={candidates} />
}
