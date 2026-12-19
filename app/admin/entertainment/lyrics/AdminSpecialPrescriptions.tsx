'use client'

import styles from './AdminSpecialPrescriptions.module.css'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { estimateSpecialCost, SPECIAL_PRESCRIPTION_MAX_FEE, type SpecialPrescriptionConfig } from '@/lib/special-prescription-policy'

const endpoint = '/api/admin/entertainment/special-prescriptions'
const stateNames: Record<string, string> = { ACTIVE: '生效中', SCHEDULED: '未生效', DISABLED: '已停用', ENDED: '已结束' }
const messages: Record<string, string> = {
  DATE_OCCUPIED: '目标日期已存在一条处方，请编辑该处方或选择其他日期。',
  DAY_ENDED: '历史处方只可查看或复制。',
  DAY_NOT_FUTURE: '只能删除未来的处方。',
  DAY_ALREADY_CLAIMED: '当天已有领取记录，核心配置已锁定。',
  REVISION_CONFLICT: '配置已被修改，请刷新后再试。',
  INVALID_NAME: '请填写 1–120 字的处方名称。',
  INVALID_DATE: '请选择有效日期。',
  INVALID_SONG_COUNT: '指定单曲须选 1 首；随机歌曲池须选至少 2 首不同歌曲。',
  DUPLICATE_SONG: '同一首歌不能重复加入。',
  INVALID_FEE_AMOUNT: '挂号费须为大于 0 的整数，且不能超过安全上限。',
  INVALID_FEE_RANGE: '最低挂号费不能大于最高挂号费。',
  SONG_NOT_AVAILABLE: '部分歌曲不存在或已下架，请更新歌曲池。',
  FEATURE_OFF: '特别处方尚未启用。',
  SELECT_LIBRARY_TITLES: '请从歌词处方库重新选择标题后再保存。',
  LYRIC_TITLE_WRITES_PENDING: '歌词处方标题已可预览，保存将在正式启用后开放。',
  INVALID_LYRIC_TITLES: '处方标题无效，请重新选择。',
  LYRIC_POOL_REQUIRED: '有标题已没有启用中的歌词处方，请在处方库启用或移除该标题后再保存。',
}
type Day = SpecialPrescriptionConfig & { lockedAt: string | null; revision: number; state?: string; updatedBy?: string; updatedAt?: string }
type SavedSchedule = { day: Day | null; locked: boolean; songs: Song[]; unavailableIds: string[] }
type CopySource = SavedSchedule & { day: Day }
type Song = { id: string; title: string; artist?: string; album?: string; coverUrl?: string | null; version?: string | null; excerptCount?: number }
type Stats = { settled: number; totalAmount: number; average: number | null; minimum: number | null; maximum: number | null; anomalies: number; hasMore: boolean;
  distribution: { songId: string | null; title: string | null; count: number; ratio: number; expectedRatio: number | null }[];
  draws: { id: string; uid: number; time: string; points: number; settled: boolean; songTitle: string | null }[] }
const initial = (dateKey: string): Day => ({ dateKey, revision: 0, lockedAt: null, name: '', enabled: false, songMode: 'DEFAULT', songIds: [], lyricTitleKeys: [], feeMode: 'DEFAULT', minimum: null, maximum: null })
const percent = (n: number) => (n * 100).toFixed(1) + '%'
const timeLabel = (value: string) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))

async function request<T>(params?: URLSearchParams, init?: RequestInit) {
  const res = await fetch(endpoint + (params ? '?' + params.toString() : ''), { cache: 'no-store', ...init })
  const json = await res.json()
  if (!res.ok || !json.ok) throw Error(messages[json.code] || '请求失败，请稍后重试。')
  return json.data as T
}

export default function AdminSpecialPrescriptions() {
  const [days, setDays] = useState<Day[]>([])
  const [originalDate, setOriginalDate] = useState('')
  const [targetDate, setTargetDate] = useState('')
  const pendingDay = useRef<AbortController | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [copySource, setCopySource] = useState<CopySource | null>(null)
  const [copyMessage, setCopyMessage] = useState('')
  const [dateLocked, setDateLocked] = useState(false)
  const previewAnchor = useRef<HTMLElement | null>(null)
  const [previewSong, setPreviewSong] = useState<Song | null>(null)
  const [preview, setPreview] = useState<{ excerpts: string[]; source?: string; error?: string } | null>(null)
  const [today, setToday] = useState('')
  const [averageClaims, setAverageClaims] = useState(0)
  const [feature, setFeature] = useState(false)
  const [titleWriteOn, setTitleWriteOn] = useState(false)
  const [form, setForm] = useState<Day>(initial(''))
  const [selectedSongs, setSelectedSongs] = useState<Song[]>([])
  const [unavailable, setUnavailable] = useState<string[]>([])
  const [q, setQ] = useState('')
  const [songs, setSongs] = useState<Song[]>([])
  const [songsMore, setSongsMore] = useState(false)
  const [songsOffset, setSongsOffset] = useState(0)
  const [offset, setOffset] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [stats, setStats] = useState<Stats | null>(null)
  const [uid, setUid] = useState('')
  const [exactSong, setExactSong] = useState('')
  const [points, setPoints] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [statsOffset, setStatsOffset] = useState(0)
  const readOnly = dateLocked || Boolean(form.lockedAt) || Boolean(form.dateKey && today && form.dateKey < today)
  const setError = (error: unknown) => setNotice(error instanceof Error ? error.message : '请求失败，请稍后重试。')
  const refresh = useCallback(async (position: number) => {
    const d = await request<{ days: Day[]; today: string; averageClaims: number; hasMore: boolean; featureOn: boolean; titleWriteOn: boolean }>(
      new URLSearchParams({ offset: String(position) }),
    )
    setDays(d.days); setOffset(position); setToday(d.today); setAverageClaims(d.averageClaims); setHasMore(d.hasMore); setFeature(d.featureOn); setTitleWriteOn(d.titleWriteOn)
    return d.today
  }, [])
  useEffect(() => { refresh(0).catch(setError); return () => pendingDay.current?.abort() }, [refresh])
  useEffect(() => {
    if (form.songMode === 'DEFAULT') return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      request<{ songs: Song[]; hasMore: boolean }>(new URLSearchParams({ view: 'songs', q, offset: String(songsOffset) }), { signal: controller.signal })
        .then((result) => { setSongs(result.songs); setSongsMore(result.hasMore) })
        .catch((error) => { if (!controller.signal.aborted) setError(error) })
    }, 220)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [q, songsOffset, form.songMode])
  useEffect(() => {
    if (!previewSong) return
    previewAnchor.current?.scrollIntoView({ block: 'nearest' })
    const controller = new AbortController()
    request<{ excerpts: string[]; source: string }>(new URLSearchParams({ view: 'song-preview', titleKey: previewSong.id }), { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setPreview(result) })
      .catch((error) => { if (!controller.signal.aborted) setPreview({ excerpts: [], error: error instanceof Error ? error.message : '无法预览歌词。' }) })
    return () => controller.abort()
  }, [previewSong])

  const estimate = useMemo(() => estimateSpecialCost(form, averageClaims), [form, averageClaims])

  function addSong(song: Song) {
    setSelectedSongs((items) => form.songMode === 'SINGLE' ? [song] : items.some((entry) => entry.id === song.id) ? items : [...items.filter((entry) => form.lyricTitleKeys?.includes(entry.id)), song])
    if (form.songMode === 'SINGLE') {
      setForm((current) => ({ ...current, songIds: [], lyricTitleKeys: [song.id] }))
      setUnavailable([])
    } else setForm((current) => current.lyricTitleKeys?.includes(song.id) ? current : { ...current, songIds: [], lyricTitleKeys: [...(current.lyricTitleKeys ?? []), song.id] })
  }

  function resetEditor() {
    pendingDay.current?.abort(); setBusy(false); setLoaded(false); setDateLocked(false); setTargetDate('')
    setOriginalDate(''); setForm(initial('')); setSelectedSongs([]); setUnavailable([]); setStats(null); setNotice('')
    setPreviewSong(null); setPreview(null); setExactSong(''); setCopySource(null); setCopyMessage('')
  }

  function showPreview(song: Song) {
    setPreview(null); setPreviewSong({ ...song })
  }

  async function stageCopy(date: string) {
    resetEditor()
    const controller = new AbortController()
    pendingDay.current = controller
    setBusy(true)
    try {
      const result = await request<SavedSchedule>(new URLSearchParams({ dateKey: date }), { signal: controller.signal })
      if (controller.signal.aborted) return
      if (!result.day) { setNotice('这条排期已不存在，无法复制。'); return }
      setCopySource({ ...result, day: result.day })
    } catch (error) { if (!controller.signal.aborted) setError(error) }
    finally { if (!controller.signal.aborted) setBusy(false) }
  }

  async function openDay(date: string, useCopy = true) {
    if (!date) { resetEditor(); return }
    const controller = new AbortController()
    pendingDay.current?.abort()
    pendingDay.current = controller
    setTargetDate(date); setLoaded(false); setDateLocked(false); setBusy(true); setNotice(''); setStats(null); setExactSong(''); setCopyMessage('')
    setPreviewSong(null); setPreview(null)
    try {
      const result = await request<SavedSchedule>(new URLSearchParams({ dateKey: date }), { signal: controller.signal })
      if (controller.signal.aborted) return
      const source = useCopy ? copySource : null
      const copy = source && !result.day && !result.locked && date >= today ? source : null
      setOriginalDate(result.day ? date : '')
      if (copy) {
        const { name, songMode, songIds, lyricTitleKeys, feeMode, minimum, maximum } = copy.day
        setForm({ ...initial(date), name, songMode, songIds, lyricTitleKeys, feeMode, minimum, maximum })
        setSelectedSongs(copy.songs); setUnavailable(copy.unavailableIds)
        setCopyMessage('已带入原排期设置，默认不启用。确认后再保存。')
      } else {
        setForm(result.day ?? initial(date))
        setSelectedSongs(result.songs); setUnavailable(result.unavailableIds)
        if (source) setCopyMessage(result.day ? '这天已有排期，已载入原设置，未复制或覆盖。' : '这天已锁定或已结束，未复制。')
      }
      const from = copy?.day ?? result.day
      if (from?.songIds.length && !from.lyricTitleKeys && (copy?.songs ?? result.songs)[0]?.title) {
        setSongsOffset(0); setQ((copy?.songs ?? result.songs)[0].title)
      }
      setCopySource(null); setDateLocked(result.locked); setLoaded(true)
    } catch (error) { if (!controller.signal.aborted) setError(error) }
    finally { if (!controller.signal.aborted) setBusy(false) }
  }

  async function save() {
    if (!loaded || targetDate !== form.dateKey) return
    setBusy(true); setNotice('')
    try {
      const result = await request<{ day: Day }>(undefined, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: form.revision, config: form }) })
      setOriginalDate(result.day.dateKey); setForm(result.day); await refresh(offset); setNotice('已保存。')
    } catch (error) { setError(error) } finally { setBusy(false) }
  }

  async function remove() {
    if (!window.confirm('删除这条尚未生效的处方？')) return
    setBusy(true); setNotice('')
    try {
      await request(undefined, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dateKey: form.dateKey, revision: form.revision }) })
      resetEditor(); await refresh(0); setNotice('已删除。')
    } catch (error) { setError(error) } finally { setBusy(false) }
  }

  async function loadStats(position: number) {
    setNotice('')
    try {
      const params = new URLSearchParams({ view: 'stats', dateKey: form.dateKey, offset: String(position), uid, songId: exactSong, points })
      if (from) params.set('from', from + '+08:00')
      if (to) params.set('to', to + '+08:00')
      setStats(await request<Stats>(params)); setStatsOffset(position)
    } catch (error) { setError(error) }
  }

  const choosingSong = form.songMode !== 'DEFAULT'
  const titleKeys = form.lyricTitleKeys ?? []
  const editingLegacyTracks = choosingSong && !form.lyricTitleKeys && form.songIds.length > 0
  const wideDate = targetDate || '尚未选择'
  const currentState = !form.enabled ? '保存后不启用' : targetDate > today ? '保存后按日生效' : targetDate < today ? '已结束' : '保存后当天生效'
  const songSummary = form.songMode === 'DEFAULT' ? '沿用默认随机' : form.songMode === 'SINGLE' ? '指定一个处方标题' : '多个处方标题随机'
  const feeSummary = form.feeMode === 'DEFAULT' ? '默认随机（7–27）' : form.feeMode === 'FIXED' ? (form.minimum ?? '未填') + ' 挂号费/人' : (form.minimum ?? '未填') + '–' + (form.maximum ?? '未填') + ' 挂号费/人'
  const songLabel = (song: Song) => song.excerptCount !== undefined ? song.excerptCount + ' 句已启用处方' : [song.artist, song.album, song.version].filter(Boolean).join(' · ')

  return <section id="special-prescriptions" className={styles.panel}>
    <header className={styles.header}>
      <div><h2>特别处方</h2><p>为指定日期安排歌曲与挂号费。领取仍使用原有入口。</p></div>
      <button type="button" className={styles.primary} disabled={!feature || busy} onClick={resetEditor}>新增特别处方</button>
    </header>
    {!feature && <p className={styles.banner}>特别处方尚未启用。</p>}
    {feature && !titleWriteOn && <p role="status" className={styles.banner}>歌词处方标题已可搜索和预览，保存新标题将在正式启用后开放。已有排期与领取不受影响。</p>}

    <section className={styles.group} aria-labelledby="rx-date-heading">
      <h3 id="rx-date-heading">选择生效日期</h3>
      <label htmlFor="rx-issue-date">生效日期（北京时间）<input id="rx-issue-date" aria-describedby="rx-date-help" type="date" disabled={!today || (busy && loaded)} value={targetDate} onChange={(e) => void openDay(e.target.value)}/></label>
      <p id="rx-date-help" className={styles.muted}>当天 00:00 至次日 00:00。若该日已有排期，会直接载入；未有人成功领取时，保存的新设置直接替换原排期。</p>
      {busy && !loaded && <p aria-live="polite">正在读取排期设置…</p>}
      {copySource && <p role="status" className={styles.banner}>已选「{copySource.day.name}」作为复制来源。用上方同一个日期框选择空白日期。</p>}
      {copyMessage && <p role="status" className={styles.banner}>{copyMessage}</p>}
      {!loaded && !busy && notice && <div className={styles.actions}><p role="status">{notice}</p>{(targetDate || !today) && <button type="button" onClick={() => targetDate ? void openDay(targetDate) : void refresh(0).catch(setError)}>重试读取</button>}</div>}
      {days.length > 0 ? <ul className={styles.rows}>{days.map((day) => <li key={day.dateKey} className={styles.row}>
        <div><strong>{day.dateKey} · {day.name}</strong><p>{stateNames[day.state || '']}{day.lockedAt ? ' · 已锁定' : ''}</p></div>
        <div className={styles.actions}><button type="button" disabled={busy} onClick={() => { setCopySource(null); void openDay(day.dateKey, false) }}>查看 / 编辑</button>
          <button type="button" disabled={!feature || busy} onClick={() => void stageCopy(day.dateKey)}>复制到其他日期</button></div>
      </li>)}</ul> : <p className={styles.muted}>暂无排期</p>}
      <div className={styles.actions}>
        {offset > 0 && <button type="button" disabled={busy} onClick={() => void refresh(Math.max(0, offset - 15)).catch(setError)}>上一页</button>}
        {hasMore && <button type="button" disabled={busy} onClick={() => void refresh(offset + 15).catch(setError)}>下一页</button>}
      </div>
    </section>

    <h3 className={styles.editorTitle}>{loaded ? (readOnly ? '查看特别处方' : originalDate ? '编辑特别处方' : '新建特别处方') : '特别处方设置'}</h3>
    {loaded && unavailable.length > 0 && <p className={styles.banner} role="alert">有 {unavailable.length} 个标题或旧歌曲资源已不可用。系统不会改发其他标题。</p>}
    {loaded && readOnly && <p className={styles.banner}>这条排期已锁定或已结束，仅可查看、查询明细或复制。</p>}
    {loaded && form.dateKey === targetDate && <fieldset disabled={!feature || readOnly || busy} className={styles.editor} aria-label="特别处方配置">
      <section className={styles.group} aria-labelledby="rx-name-heading">
        <h4 id="rx-name-heading">基本设置</h4>
        <label htmlFor="rx-name">名称<input id="rx-name" placeholder="仅后台可见" maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}/></label>
      </section>
      <section className={styles.group} aria-labelledby="rx-song-heading">
        <h4 id="rx-song-heading">歌词处方</h4>
        <label htmlFor="rx-song-mode">歌曲分配<select id="rx-song-mode" aria-label="歌曲分配" value={form.songMode} onChange={(e) => { setSelectedSongs([]); setUnavailable([]); setPreviewSong(null); setPreview(null); setForm({ ...form, songMode: e.target.value as Day['songMode'], songIds: [], lyricTitleKeys: [] }) }}>
          <option value="DEFAULT">默认随机</option><option value="SINGLE">指定一个处方标题</option><option value="POOL">多个处方标题随机</option>
        </select></label>
        {choosingSong && <>
          <p className={styles.muted}>直接选歌词处方库里的歌名，不需要绑定专辑或曲库单曲。</p>
          {editingLegacyTracks && <p className={styles.banner}>这是旧的曲库排期（{selectedSongs.map((song) => song.title).join('、') || '标题不可读'}）。原记录会保留；如需更新，请从下方重新选择处方标题后保存。</p>}
          {titleKeys.length > 0 && <div><h5>已选 {titleKeys.length} 个处方标题</h5><ul className={styles.rows}>{titleKeys.map((id) => {
            const song = selectedSongs.find((entry) => entry.id === id)
            return <li key={id} className={styles.row}>
              <div className={styles.songText}>{song?.coverUrl && <span aria-hidden="true" className={styles.cover} style={{ backgroundImage: 'url(' + JSON.stringify(song.coverUrl) + ')' }}/>}<strong>{song?.title || '不可用歌曲'}</strong><p>{song ? songLabel(song) : id} · {percent(1 / titleKeys.length)}</p></div>
              <div className={styles.actions}>{song && <button type="button" onClick={() => showPreview(song)}>预览歌词</button>}
                <button type="button" onClick={() => { setSelectedSongs((items) => items.filter((item) => item.id !== id)); setUnavailable(unavailable.filter((item) => item !== id)); setForm({ ...form, lyricTitleKeys: titleKeys.filter((item) => item !== id) }) }}>移除</button></div>
            </li>
          })}</ul></div>}
          <label htmlFor="rx-song-search">搜索处方标题<input id="rx-song-search" type="search" placeholder="输入歌词处方库里的歌名" value={q} onChange={(e) => { setSongsOffset(0); setQ(e.target.value) }}/></label>
          {previewSong && <aside ref={previewAnchor} className={styles.preview} aria-label="发放歌词预览">
      <div className={styles.header}><div><h4>发放歌词预览</h4><p>{previewSong.title} · {songLabel(previewSong)}</p></div><button type="button" onClick={() => { setPreviewSong(null); setPreview(null) }}>关闭预览</button></div>
            <div aria-live="polite">{!preview ? <p>正在加载歌词…</p> : preview.error ? <p>{preview.error}</p> : <>
        <p>{preview.source === 'CONFIGURED' ? (preview.excerpts.length > 1 ? '可能随机发放以下任一句' : '已配置的发放歌词') : '这个标题没有启用中的歌词处方。请在处方库启用后再选择。'}</p>
        {preview.excerpts.length > 0 && <ol>{preview.excerpts.map((line, index) => <li key={index}>{line}</li>)}</ol>}
      </>}</div>
      <p className={styles.muted}>只预览处方库实际启用的句子；领取时使用同一个候选池。</p>
    </aside>}
          <ul className={styles.rows}>{songs.map((song) => <li key={song.id} className={styles.row}>
            <div className={styles.songText}>{song.coverUrl && <span aria-hidden="true" className={styles.cover} style={{ backgroundImage: 'url(' + JSON.stringify(song.coverUrl) + ')' }}/>}<strong>{song.title}</strong><p>{songLabel(song)}</p></div>
            <div className={styles.actions}><button type="button" onClick={() => showPreview(song)}>预览歌词</button>
              <button type="button" disabled={titleKeys.includes(song.id)} onClick={() => { addSong(song); showPreview(song) }}>{titleKeys.includes(song.id) ? '已添加' : '添加'}</button></div>
          </li>)}</ul>
          {!songs.length && <p className={styles.muted}>没有匹配的已启用处方标题。</p>}
          <div className={styles.actions}>
            {songsOffset > 0 && <button type="button" onClick={() => setSongsOffset(Math.max(0, songsOffset - 24))}>上一页歌曲</button>}
            {songsMore && <button type="button" onClick={() => setSongsOffset(songsOffset + 24)}>下一页歌曲</button>}
            {form.songMode === 'POOL' && songs.length > 0 && <button type="button" onClick={() => {
              const merged = new Map([...selectedSongs, ...songs].map((song) => [song.id, song]))
              setSelectedSongs([...merged.values()]); setForm({ ...form, songIds: [], lyricTitleKeys: [...new Set([...titleKeys, ...songs.map(song => song.id)])] })
            }}>添加本页全部</button>}
          </div>
        </>}
      </section>
      <section className={styles.group} aria-labelledby="rx-fee-heading">
        <h4 id="rx-fee-heading">挂号费</h4>
        <label htmlFor="rx-fee-mode">挂号费奖励<select id="rx-fee-mode" aria-label="挂号费奖励" value={form.feeMode} onChange={(e) => setForm({ ...form, feeMode: e.target.value as Day['feeMode'], minimum: null, maximum: null })}>
          <option value="DEFAULT">默认随机（7–27）</option><option value="FIXED">统一固定金额</option><option value="RANGE">指定随机区间</option>
        </select></label>
        {form.feeMode !== 'DEFAULT' && <div className={styles.fields}>
          <label htmlFor="rx-min-fee">{form.feeMode === 'FIXED' ? '固定挂号费' : '最低挂号费'}<input id="rx-min-fee" type="number" min={1} max={SPECIAL_PRESCRIPTION_MAX_FEE} value={form.minimum ?? ''} onChange={(e) => setForm({ ...form, minimum: e.target.value ? Number(e.target.value) : null })}/></label>
          {form.feeMode === 'RANGE' && <label htmlFor="rx-max-fee">最高挂号费<input id="rx-max-fee" type="number" min={1} max={SPECIAL_PRESCRIPTION_MAX_FEE} value={form.maximum ?? ''} onChange={(e) => setForm({ ...form, maximum: e.target.value ? Number(e.target.value) : null })}/></label>}
        </div>}
      </section>
      <section className={styles.group} aria-labelledby="rx-save-heading">
        <h4 id="rx-save-heading">确认排期</h4>
        <label className={styles.check}><input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })}/> 启用</label>
        <div className={styles.summary}>
          <p><strong>{wideDate}</strong> · {currentState}</p>
          <p>{songSummary} · {feeSummary}</p>
          <p>预计支出 <strong>{estimate.expected.toLocaleString('zh-CN')}</strong> 挂号费</p>
          <p className={styles.muted}>按近 14 天日均 {averageClaims} 人估算 · 范围 {estimate.min.toLocaleString('zh-CN')}–{estimate.max.toLocaleString('zh-CN')}，不是发放上限。</p>
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.primary} disabled={!form.dateKey || (!titleWriteOn && titleKeys.length > 0)} onClick={() => void save()}>保存特别处方</button>
          {form.revision > 0 && originalDate === form.dateKey && form.dateKey > today && <button type="button" onClick={() => void remove()}>删除未生效处方</button>}
        </div>
        {notice && <p role="status" className={styles.banner}>{notice}</p>}
      </section>
    </fieldset>}

    {loaded && form.dateKey === targetDate && form.revision > 0 && <details className={styles.group}><summary>领取统计与明细</summary>
      <p>配置版本 {form.revision}{form.updatedAt && ' · 修改于 ' + timeLabel(form.updatedAt)}{form.updatedBy && ' · 操作人 ' + form.updatedBy}</p>
      <div className={styles.fields}>
        <label>UID <input inputMode="numeric" value={uid} onChange={(e) => setUid(e.target.value)}/></label>
        <label>歌曲 <select value={exactSong} onChange={(e) => setExactSong(e.target.value)}><option value="">全部</option>{selectedSongs.map((song) => <option value={song.id} key={song.id}>{song.title}</option>)}</select></label>
        <label>金额 <input inputMode="numeric" value={points} onChange={(e) => setPoints(e.target.value)}/></label>
        <label>北京时间起 <input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)}/></label>
        <label>北京时间止 <input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)}/></label>
        <button type="button" onClick={() => void loadStats(0)}>查看领取统计与明细</button>
      </div>
      {stats && <>
        <p>到账 {stats.settled} 人 · 总额 {stats.totalAmount} · 人均 {stats.average?.toFixed(1) ?? '—'} · 最低/最高 {stats.minimum ?? '—'}/{stats.maximum ?? '—'} · 异常 {stats.anomalies}</p>
        <ul>{stats.distribution.map((row, index) => <li key={row.songId || index}>{row.title || '未匹配歌曲'} · {row.count} 人（{percent(row.ratio)}）{row.expectedRatio !== null && ' · 理论 ' + percent(row.expectedRatio)}</li>)}</ul>
        <ul>{stats.draws.map((row) => <li key={row.id}>UID {row.uid} · {timeLabel(row.time)} · {row.songTitle || '—'} · {row.points} 挂号费 · {row.settled ? '已到账' : '需核查账本'}</li>)}</ul>
        {statsOffset > 0 && <button type="button" onClick={() => void loadStats(Math.max(0, statsOffset - 30))}>上一页明细</button>}
        {stats.hasMore && <button type="button" onClick={() => void loadStats(statsOffset + 30)}>下一页明细</button>}
      </>}
    </details>}
  </section>
}
