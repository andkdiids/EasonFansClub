'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { ReactNode } from 'react'
import { canGoBackToPostSource } from '@/lib/post-return-visit'

export function PostSourceBackLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const router = useRouter()
  return <Link href={href} className={className} onClick={(event) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || !canGoBackToPostSource()) return
    event.preventDefault()
    router.back()
  }}>{children}</Link>
}
