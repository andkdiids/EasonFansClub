'use client'

import { useEffect, useState, type FormEvent } from 'react'
import type { VideoCompressionSettings } from '@/lib/web-post-video-compression'

type VideoSetup = {
  enabled: boolean
  maxDurationSeconds: 15 | 30 | 60 | null
  adminMaxDurationSeconds?: 15 | 30 | 60 | null
  maxBytes: number | null
  maxCount: number | null
  processing: VideoCompressionSettings
}

export function PostVideoSettingsPanel() {
  const [expanded, setExpanded] = useState(false)
  const [config, setConfig] = useState<VideoSetup | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const endpoint = '/api/admin/posts/video-settings'
  useEffect(() => {
    if (!expanded) return
    const abort = new AbortController()
    setBusy(true)
    setMessage('')
    fetch(endpoint, {credentials: 'same-origin', cache: 'no-store', signal: abort.signal})
      .then(async response => {
        if (!response.ok) throw new Error()
        const body = await response.json() as {config: VideoSetup}
        if (!abort.signal.aborted) setConfig(body.config)
      }).catch(() => {if (!abort.signal.aborted) setMessage('读取设置失败，可关闭后重新打开。')})
      .finally(() => {if (!abort.signal.aborted) setBusy(false)})
    return () => abort.abort()
  }, [expanded])
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!config || busy) return
    setBusy(true)
    setMessage('')
    const {enabled, maxDurationSeconds, adminMaxDurationSeconds = null, maxBytes, maxCount, processing} = config
    try {
      const r = await fetch(endpoint, {method: 'PATCH', credentials: 'same-origin', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({enabled,maxDurationSeconds,adminMaxDurationSeconds,maxBytes,maxCount,processing})})
      if (!r.ok) throw new Error()
      const body = await r.json() as {config: VideoSetup}
      setConfig(body.config)
      setMessage('设置已保存，对后续视频生效。')
    } catch {
      setMessage('保存失败，已保留修改，可重试。')
    } finally {setBusy(false)}
  }
  const control = 'mt-1 w-full rounded-lg border border-slate-300 bg-transparent p-2 text-sm dark:border-slate-700'
  return <section className="mx-auto mb-3 max-w-screen-xl rounded-xl border border-slate-200 p-3 dark:border-slate-700">
    <button type="button" aria-expanded={expanded} className="text-sm font-semibold text-blue-600 dark:text-blue-300"
      onClick={() => setExpanded(value => !value)}>视频发布设置 {expanded ? '−' : '+'}</button>
    {expanded && <>
      {config ? <form onSubmit={save} className="mt-3 space-y-3">
        <fieldset disabled={busy} className="grid grid-cols-2 gap-3 border-0 p-0 md:grid-cols-4">
          <label>视频发帖<select className={control} value={String(config.enabled)} onChange={e=>setConfig({...config,enabled:e.target.value==='true'})}><option value="true">开放</option><option value="false">关闭</option></select></label>
          <label>普通用户最长时长<select className={control} value={config.maxDurationSeconds ?? 'none'} onChange={e=>setConfig({...config,maxDurationSeconds:e.target.value==='none'?null:Number(e.target.value) as 15|30|60})}><option value={15}>15 秒</option><option value={30}>30 秒</option><option value={60}>60 秒</option><option value="none">不限时长</option></select></label>
          <label>管理员最长时长<select className={control} value={config.adminMaxDurationSeconds ?? 'none'} onChange={e=>setConfig({...config,adminMaxDurationSeconds:e.target.value==='none'?null:Number(e.target.value) as 15|30|60})}><option value={15}>15 秒</option><option value={30}>30 秒</option><option value={60}>60 秒</option><option value="none">不限时长（仍受服务资源上限保护）</option></select></label>
          <label>单个文件上限（MB）<input className={control} type="number" min="1" max="128" step="1" placeholder="默认 128" value={config.maxBytes === null ? '' : config.maxBytes / 1048576}
            onChange={e=>setConfig({...config,maxBytes:e.target.value?Number(e.target.value)*1048576:null})}/></label>
          <label>每帖视频数量<input className={control} type="number" min="1" max="3" placeholder="默认 3" value={config.maxCount ?? ''}
            onChange={e=>setConfig({...config,maxCount:e.target.value?Number(e.target.value):null})}/></label>
          <label>视频自动压缩<select className={control} value={String(config.processing.enabled)} onChange={e=>setConfig({...config,processing:{...config.processing,enabled:e.target.value==='true'}})}><option value="true">开启</option><option value="false">关闭</option></select></label>
          <label>最高视频分辨率<select className={control} value={config.processing.resolution} onChange={e=>setConfig({...config,processing:{...config.processing,resolution:Number(e.target.value) as 480|720|1080}})}><option value={480}>480P</option><option value={720}>720P</option><option value={1080}>1080P</option></select></label>
          <label>压缩质量<select className={control} value={config.processing.quality} onChange={e=>setConfig({...config,processing:{...config.processing,quality:e.target.value as VideoCompressionSettings['quality']}})}><option value="economy">节省空间</option><option value="balanced">均衡画质</option><option value="high">高清画质</option></select></label>
          <label>原始视频<select className={control} value={config.processing.original} onChange={e=>setConfig({...config,processing:{...config.processing,original:e.target.value as VideoCompressionSettings['original']}})}><option value="delete">转码成功并校验后删除</option><option value="keep">保留</option></select></label>
        </fieldset>
        <button type="submit" disabled={busy} className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white disabled:opacity-50">保存设置</button>
      </form> : busy ? <p className="mt-2 text-sm">正在读取设置…</p> : null}
      {message && <p role="status" className="mt-2 text-sm">{message}</p>}
    </>}
  </section>
}
