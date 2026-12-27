'use client'

import { usePathname } from 'next/navigation'
import { useLayoutEffect } from 'react'
import { PostProfileCardHost } from '@/components/PostProfileCardHost'
import { finishPostProfileNavigation, notePostProfileReturnPop, resetPostProfileVisits, restorePostProfileReturn, setPostProfileViewer } from '@/lib/post-profile-return'
import { capturePostReturn, finishPostNavigation, notePostReturnPop, resetPostReturnVisits, restorePostReturnVisit, setPostReturnViewer } from '@/lib/post-return-visit'

export function PostReturnBoundary({ viewerScope }: { viewerScope: string }) {
  const pathname = usePathname()
  useLayoutEffect(() => {
    setPostReturnViewer(viewerScope)
    setPostProfileViewer(viewerScope)
    const clear = () => {resetPostReturnVisits();resetPostProfileVisits()}
    document.addEventListener('click', capturePostReturn, true)
    window.addEventListener('popstate', notePostReturnPop, true)
    window.addEventListener('popstate', notePostProfileReturnPop, true)
    window.addEventListener('ecfc:navigation-cleared', clear)
    return () => {
      document.removeEventListener('click', capturePostReturn, true)
      window.removeEventListener('popstate', notePostReturnPop, true)
      window.removeEventListener('popstate', notePostProfileReturnPop, true)
      window.removeEventListener('ecfc:navigation-cleared', clear)
    }
  }, [viewerScope])
  useLayoutEffect(() => {
    finishPostNavigation()
    finishPostProfileNavigation()
    const restoreProfile=restorePostProfileReturn()
    const restorePost=restoreProfile?undefined:restorePostReturnVisit()
    return ()=>{restoreProfile?.();restorePost?.()}
  }, [pathname, viewerScope])
  return <><style>{'.app-page-content[data-post-return-pending]{visibility:hidden}.ecfc-post-profile-avatar-trigger{padding:0;border:0;cursor:pointer}.ecfc-post-profile-name-trigger{display:inline-flex;min-width:0;max-width:100%;padding:0;border:0;background:none;color:inherit;font:inherit;text-align:inherit;cursor:pointer}.ecfc-post-profile-avatar-trigger:focus-visible,.ecfc-post-profile-name-trigger:focus-visible{outline:2px solid var(--primary);outline-offset:2px}'}</style><PostProfileCardHost viewerScope={viewerScope}/></>
}
