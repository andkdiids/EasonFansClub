'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
type Saved = { title?: string; savedAt?: number }
export function AvatarFrameStart({viewerUid}: {viewerUid?:number}) {
  const router = useRouter()
  const [local, setLocal] = useState<Array<[string, Saved]>>([])
  useEffect(() => {
    if (!viewerUid) { setLocal([]); return }
    try {
      const data = JSON.parse(localStorage.getItem('ecfc-avatar-frame-local:' + viewerUid) || '{}') as Record<string,Saved>
      setLocal(Object.entries(data).filter(([id, draft]) => /^[a-f0-9-]{36}$/.test(id) && draft && typeof draft === 'object')
        .sort(([,a],[,b]) => (b.savedAt || 0) - (a.savedAt || 0)))
    } catch { setLocal([]) }
  }, [viewerUid])
  return <main className="mx-auto max-w-2xl space-y-4 px-4 py-8">
    <h1 className="text-2xl font-black">头像框制作</h1>
    <p>新作品从空白画布开始，不会覆盖已有草稿。要修订已投稿作品，请从「我的创作」选择原项目。</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={() => router.push('/studio/avatar-frame?fresh=' + crypto.randomUUID())} className="min-h-10 bg-brand-950 px-4 text-sm font-bold text-white">新建头像框</button>
      <Link href="/studio/my" className="inline-flex min-h-10 items-center border px-4 text-sm font-bold">继续编辑已有作品</Link>
      {viewerUid ? <Link href="/studio/avatar-frame?resume=1" className="inline-flex min-h-10 items-center border px-4 text-sm font-bold">继续原本机草稿</Link> : null}
    </div>
    {local.length ? <section className="space-y-2"><h2 className="font-bold">本机草稿</h2>{local.map(([id, row]) =>
      <Link className="block min-h-9 border p-2 text-sm" key={id} href={'/studio/avatar-frame?fresh=' + id}>{row.title || '未命名头像框'}</Link>)}</section> : null}
  </main>
}
