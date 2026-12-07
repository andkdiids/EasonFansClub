'use client'

import { usePathname } from 'next/navigation'
import { useLayoutEffect } from 'react'
import { capturePostReturn, finishPostNavigation, notePostReturnPop, resetPostReturnVisits, restorePostReturnVisit, setPostReturnViewer } from '@/lib/post-return-visit'

export function PostReturnBoundary({ viewerScope }: { viewerScope: string }) {
  const pathname = usePathname()
  useLayoutEffect(() => {
    setPostReturnViewer(viewerScope)
    const clear = () => resetPostReturnVisits()
    document.addEventListener('click', capturePostReturn, true)
    window.addEventListener('popstate', notePostReturnPop, true)
    window.addEventListener('ecfc:navigation-cleared', clear)
    return () => {
      document.removeEventListener('click', capturePostReturn, true)
      window.removeEventListener('popstate', notePostReturnPop, true)
      window.removeEventListener('ecfc:navigation-cleared', clear)
    }
  }, [viewerScope])
  useLayoutEffect(() => {
    finishPostNavigation()
    return restorePostReturnVisit()
  }, [pathname, viewerScope])
  return <style>{'.app-page-content[data-post-return-pending]{visibility:hidden}'}</style>
}
