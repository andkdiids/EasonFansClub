'use client'

import {useRouter} from 'next/navigation'
import {useCallback, useEffect, useRef, useState} from 'react'
import {PostComposerVideos, type PostComposerVideosHandle} from '@/components/posts/PostComposerVideos'

type Snapshot = {
  state: 'PROCESSING' | 'FAILED' | 'READY'
  assets: {id: string; state: 'PROCESSING' | 'FAILED' | 'READY'; durationMs: number | null}[]
}

import {RichTextEditor} from '@/components/posts/RichTextEditor'
import {validateRichPostContent, type RichTextContent} from '@/lib/rich-text'

const idle = () => {}

export function PostVideoSubmissionPanel({postId, title, returnTo, initialState, canManage, editInitial}: Readonly<{
  postId: string; title: string; returnTo?: string | null; initialState: 'PROCESSING' | 'FAILED'; canManage: boolean
  editInitial?: {revision: string; content: string; richContent: unknown} | null
}>) {
  const router = useRouter()
  const endpoint = '/api/posts/' + encodeURIComponent(postId) + '/video-submission'
  const [snapshot, setSnapshot] = useState<Snapshot>({state: initialState, assets: []})
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editorBusy, setEditorBusy] = useState(false)
  const [editTitle, setEditTitle] = useState(title)
  const [editContent, setEditContent] = useState(editInitial?.content ?? '')
  const [editRich, setEditRich] = useState<RichTextContent | null>(() => {
    const checked = validateRichPostContent(editInitial?.richContent)
    return checked.valid ? checked.value : null
  })
  const [uploadBusy, setUploadBusy] = useState(false)
  const [uploadEnabled, setUploadEnabled] = useState(false)
  const [replaceId, setReplaceId] = useState<string | null>(null)
  const [uploaded, setUploaded] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const uploader = useRef<PostComposerVideosHandle>(null)
  const mutation = useRef(false)
  const activeReads = useRef(0)
  const load = useCallback(async (signal?: AbortSignal) => {
    const seq = ++activeReads.current
    try {
      const res = await fetch(endpoint, {cache: 'no-store', signal})
      if (!res.ok) throw new Error('查看视频状态失败')
      const data = await res.json() as Snapshot
      if (seq !== activeReads.current || signal?.aborted) return
      setSnapshot(data)
      if (data.state === 'READY') router.refresh()
    } catch {
      if (seq === activeReads.current && !signal?.aborted) setMessage('暂时无法更新视频状态，可以刷新重试。')
    }
  }, [endpoint, router])

  useEffect(() => {
    if (editing) return
    const control = new AbortController()
    let timer = 0
    void load(control.signal)
    if (snapshot.state === 'PROCESSING') {
      timer = window.setInterval(() => {
        if (document.visibilityState === 'visible' && !mutation.current) void load(control.signal)
      }, 12_000)
    }
    return () => {control.abort();window.clearInterval(timer)}
  }, [editing, load, snapshot.state])

  const apply = useCallback(async (action: 'retry' | 'replace' | 'remove', id: string, replacementId?: string) => {
    if (mutation.current) return
    mutation.current = true
    ++activeReads.current
    setPending(true)
    setMessage('')
    try {
      const res = await fetch(endpoint, {method: 'PATCH', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({action, assetId: id, replacementId}), signal: AbortSignal.timeout(15_000)})
      const data = await res.json()
      if (!res.ok) throw new Error(data?.message || '操作没有完成，请重试。')
      setReplaceId(null)
      setUploaded(null)
      setSnapshot({state: 'PROCESSING', assets: []})
      await load()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '操作没有完成，请重试。')
    } finally {mutation.current=false;setPending(false)}
  }, [endpoint,load])

  async function saveText() {
    if (!editInitial || editorBusy || mutation.current) return
    mutation.current = true
    setPending(true)
    setMessage('')
    try {
      const res = await fetch('/api/posts/' + encodeURIComponent(postId), {method: 'PATCH',
        headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({videoHeldEdit: true, revision: editInitial.revision,
          title: editTitle, content: editContent, richContent: editRich})})
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.message || '保存失败，请重试。')
      router.refresh()
      setEditing(false)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败，请重试。')
    } finally {mutation.current = false;setPending(false)}
  }

  return <main className="mx-auto max-w-xl px-4 py-10">
    <div className="rounded-2xl border border-slate-200 p-5 dark:border-slate-800">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p role="status" className="mt-2 text-sm">{snapshot.state === 'FAILED' ? '视频处理失败'
        : snapshot.state === 'READY' ? '视频已就绪，正在更新帖子状态' : '视频处理中'}</p>
      <p className="mt-2 text-sm opacity-75">{snapshot.state === 'FAILED'
        ? '帖子内容已保存。你可以重新处理、更换或移除失败的视频。'
        : '后台处理完会自动接续审核或发布，不必停留在此页。'}</p>
      {message ? <p role="alert" className="mt-3 text-sm text-red-500">{message}</p> : null}
      {editInitial && snapshot.state !== 'READY' && (editing ? <form className="mt-4 space-y-3" onSubmit={(event) => {event.preventDefault(); void saveText()}}>
        <label className="block text-sm">标题
          <input value={editTitle} onChange={(event) => setEditTitle(event.target.value)} maxLength={120} required
            className="mt-1 block w-full rounded-lg border bg-transparent px-3 py-2" />
        </label>
        <RichTextEditor initialContent={editContent} initialRichContent={editRich}
          onBusyChange={setEditorBusy} onChange={(rich, plain) => {setEditRich(rich);setEditContent(plain)}} />
        <div className="flex gap-3">
          <button type="submit" disabled={pending || editorBusy} className="rounded border px-3 py-1.5">保存</button>
          <button type="button" onClick={() => {setEditing(false);setMessage('')}} disabled={pending}>取消</button>
        </div>
      </form> : <button type="button" className="mt-3 rounded border px-3 py-1.5 text-sm" disabled={pending || uploadBusy}
        onClick={() => {setMessage('');setEditing(true)}}>编辑帖子内容</button>)}
      {canManage && !editing && snapshot.state === 'FAILED' ? <>
        <PostComposerVideos ref={uploader} ids={[]} asyncPublication disabled={pending} onReady={idle}
          onRemove={idle} onBusyChange={setUploadBusy} onAvailabilityChange={setUploadEnabled}
          onDurable={(id) => {setUploaded(id); if (replaceId) void apply('replace', replaceId, id)}} />
        <input ref={picker} type="file" hidden accept="video/*,.mov,.mp4,.webm" onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          if (file) uploader.current?.addFiles([file])
          event.currentTarget.value = ''
        }} />
        {snapshot.assets.map((asset,index) => asset.state !== 'PROCESSING' && <div key={asset.id} className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span>视频 {index+1}{asset.state === 'FAILED' ? ' · 失败' : ''}</span>
          {asset.state === 'FAILED' ? <button type="button" className="rounded border px-2 py-1" disabled={pending || uploadBusy}
            onClick={() => void apply('retry',asset.id)}>重新处理</button> : null}
          <button type="button" className="rounded border px-2 py-1" disabled={pending || uploadBusy || !uploadEnabled}
            onClick={() => {if (replaceId === asset.id && uploaded) {void apply('replace',asset.id,uploaded);return} setReplaceId(asset.id);setUploaded(null);picker.current?.click()}}>
            {replaceId === asset.id && uploaded ? '重试替换' : '更换视频'}
          </button>
          <button type="button" className="rounded border px-2 py-1 text-red-600" disabled={pending || uploadBusy}
            onClick={() => void apply('remove',asset.id)}>移除视频</button>
        </div>)}
      </> : null}
      <a href={returnTo || '/forum'} className="mt-4 inline-block text-blue-600">返回</a>
    </div>
  </main>
}
