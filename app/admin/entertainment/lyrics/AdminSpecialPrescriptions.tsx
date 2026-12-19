'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { estimateSpecialCost, SPECIAL_PRESCRIPTION_MAX_FEE, type SpecialPrescriptionConfig } from '@/lib/special-prescription-policy'

const endpoint = '/api/admin/entertainment/special-prescriptions'
const stateNames: Record<string, string> = { ACTIVE: '生效中', SCHEDULED: '未生效', DISABLED: '已停用', ENDED: '已结束' }
const messages: Record<string, string> = {
  DATE_OCCUPIED: '目標日期已存在一条处方，请编辑该处方或选择其他日期。',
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
}
type Day = SpecialPrescriptionConfig & { lockedAt: string | null; revision: number; state?: string; updatedBy?: string; updatedAt?: string }
type Song = { id: string; title: string; artist: string; album: string; coverUrl: string | null; version: string | null }
type Stats = { settled: number; totalAmount: number; average: number | null; minimum: number | null; maximum: number | null; anomalies: number; hasMore: boolean;
  distribution: { songId: string | null; title: string | null; count: number; ratio: number; expectedRatio: number | null }[];
  draws: { id: string; uid: number; time: string; points: number; settled: boolean; songTitle: string | null }[] }
const initial = (dateKey: string): Day => ({ dateKey, revision: 0, lockedAt: null, name: '', enabled: false, songMode: 'DEFAULT', songIds: [], feeMode: 'DEFAULT', minimum: null, maximum: null })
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
  const [searchDate, setSearchDate] = useState('')
  const [today, setToday] = useState('')
  const [averageClaims, setAverageClaims] = useState(0)
  const [feature, setFeature] = useState(false)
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
  const readOnly = Boolean(form.lockedAt) || Boolean(form.dateKey && today && form.dateKey < today)
  const setError = (error: unknown) => setNotice(error instanceof Error ? error.message : '请求失败，请稍后重试。')
  const refresh = useCallback(async (position: number) => {
    const d = await request<{ days: Day[]; today: string; averageClaims: number; hasMore: boolean; featureOn: boolean }>(
      new URLSearchParams({ offset: String(position) }),
    )
    setDays(d.days); setOffset(position); setToday(d.today); setAverageClaims(d.averageClaims); setHasMore(d.hasMore); setFeature(d.featureOn)
    setForm((current) => current.dateKey ? current : initial(d.today))
  }, [])
  useEffect(() => { refresh(0).catch(setError) }, [refresh])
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
  const estimate = useMemo(() => estimateSpecialCost(form, averageClaims), [form, averageClaims])

  function addSong(song: Song) {
    setSelectedSongs((items) => form.songMode === 'SINGLE' ? [song] : items.some((entry) => entry.id === song.id) ? items : [...items, song])
    if (form.songMode === 'SINGLE') {
      setForm((current) => ({ ...current, songIds: [song.id] }))
      setUnavailable([])
    } else setForm((current) => current.songIds.includes(song.id) ? current : { ...current, songIds: [...current.songIds, song.id] })
  }

  async function openDay(day: Pick<Day, 'dateKey'>, copy = false) {
    setBusy(true); setNotice(''); setStats(null); setExactSong('')
    try {
      const result = await request<{ day: Day | null; songs: Song[]; unavailableIds: string[] }>(new URLSearchParams({ dateKey: day.dateKey }))
      if (!result.day) { setNotice('当天没有特别处方。'); return }
      setOriginalDate(copy ? '' : day.dateKey)
      setForm(copy ? { ...result.day, dateKey: '', revision: 0, lockedAt: null, enabled: false } : result.day)
      setSelectedSongs(result.songs); setUnavailable(result.unavailableIds)
    } catch (error) { setError(error) } finally { setBusy(false) }
  }

  async function save() {
    setBusy(true); setNotice('')
    try {
      const result = await request<{ day: Day }>(undefined, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: form.revision, config: form, previousDate: originalDate || undefined }) })
      setOriginalDate(result.day.dateKey); setForm(result.day); await refresh(offset); setNotice('已保存。')
    } catch (error) { setError(error) } finally { setBusy(false) }
  }

  async function remove() {
    if (!window.confirm('删除这条尚未生效的处方？')) return
    setBusy(true); setNotice('')
    try {
      await request(undefined, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dateKey: form.dateKey, revision: form.revision }) })
      setOriginalDate(''); setForm(initial(today)); setSelectedSongs([]); setUnavailable([]); setStats(null); await refresh(0); setNotice('已删除。')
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

  return <section id="special-prescriptions" className="mb-6 space-y-4 rounded border border-slate-300 p-4">
    <h2 className="text-lg font-semibold">特别处方</h2>
    {!feature && <p>特别处方尚未启用。</p>}
    {notice && <p role="status">{notice}</p>}
    <button type="button" onClick={() => { setOriginalDate(''); setForm(initial(today)); setSelectedSongs([]); setUnavailable([]); setStats(null); setNotice('') }}>新增特别处方</button>
    <ul className="space-y-1">{days.map((day) => <li key={day.dateKey} className="flex flex-wrap items-center gap-3">
      <span>{day.dateKey} · {day.name} · {stateNames[day.state || '']} {day.lockedAt ? '· 已锁定' : ''}</span>
      <button type="button" onClick={() => void openDay(day)}>查看 / 编辑</button>
      <button type="button" onClick={() => void openDay(day, true)}>复制</button>
    </li>)}</ul>
    <div className="flex gap-4">
      <label>指定日期 <input type="date" value={searchDate} onChange={(e) => setSearchDate(e.target.value)}/></label>
      <button type="button" disabled={!searchDate} onClick={() => void openDay({ dateKey: searchDate })}>查询当天</button>
      {offset > 0 && <button type="button" onClick={() => void refresh(Math.max(0, offset - 15)).catch(setError)}>上一页</button>}
      {hasMore && <button type="button" onClick={() => void refresh(offset + 15).catch(setError)}>下一页</button>}
    </div>
    {unavailable.length > 0 && <p role="alert">有 {unavailable.length} 首歌曲已失效。请检查歌曲资源；系统不会改发歌曲池外的歌曲。</p>}
    <fieldset disabled={!feature || readOnly || busy} className="grid max-w-3xl gap-3">
      <label>名称 <input maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}/></label>
      <label>生效日期（北京时间） <input type="date" min={today} value={form.dateKey} onChange={(e) => setForm({ ...form, dateKey: e.target.value })}/></label>
      <label>歌曲分配 <select aria-label="歌曲分配" value={form.songMode} onChange={(e) => {setSelectedSongs([]); setUnavailable([]); setForm({ ...form, songMode: e.target.value as Day['songMode'], songIds: [] })}}>
        <option value="DEFAULT">默认随机</option><option value="SINGLE">指定单曲</option><option value="POOL">指定多曲随机</option>
      </select></label>
      {form.songMode !== 'DEFAULT' && <div className="space-y-2">
        <label>搜索歌曲或专辑 <input value={q} onChange={(e) => { setSongsOffset(0); setQ(e.target.value) }}/></label>
        <ul>{songs.map((song) => <li key={song.id}><button type="button" disabled={form.songIds.includes(song.id)} onClick={() => addSong(song)}>添加</button> {song.title} · {song.artist} · {song.album} {song.version}</li>)}</ul>
        {songsOffset > 0 && <button type="button" onClick={() => setSongsOffset(Math.max(0, songsOffset - 24))}>上一页歌曲</button>}
        {songsMore && <button type="button" onClick={() => setSongsOffset(songsOffset + 24)}>下一页歌曲</button>}
        {form.songMode === 'POOL' && <button type="button" onClick={() => { const merged = new Map([...selectedSongs, ...songs].map((song) => [song.id, song])); setSelectedSongs([...merged.values()]); setForm({ ...form, songIds: [...new Set([...form.songIds, ...songs.map(song => song.id)])] }) }}>添加本页全部</button>}
        <p>已选 {form.songIds.length} 首</p>
        <ul>{form.songIds.map((id) => { const song = selectedSongs.find((row) => row.id === id); return <li key={id}>
          {song?.coverUrl && <span style={{ backgroundImage: 'url(' + JSON.stringify(song.coverUrl) + ')' }} className="mr-2 inline-block h-8 w-8 bg-cover align-middle" aria-hidden="true"/>}
          {song ? [song.title, song.artist, song.album, song.version].filter(Boolean).join(' · ') : '不可用歌曲 ' + id} · {percent(1 / form.songIds.length)}{' '}
          <button type="button" onClick={() => {setSelectedSongs((items) => items.filter((item) => item.id !== id)); setUnavailable(unavailable.filter((item) => item !== id)); setForm({ ...form, songIds: form.songIds.filter((item) => item !== id) })}}>移除</button>
        </li>})}</ul>
      </div>}
      <label>挂号费奖励 <select aria-label="挂号费奖励" value={form.feeMode} onChange={(e) => setForm({ ...form, feeMode: e.target.value as Day['feeMode'], minimum: null, maximum: null })}>
        <option value="DEFAULT">默认随机</option><option value="FIXED">统一固定金额</option><option value="RANGE">指定随机区间</option>
      </select></label>
      {form.feeMode !== 'DEFAULT' && <label>{form.feeMode === 'FIXED' ? '固定挂号费' : '最低挂号费'} <input type="number" min={1} max={SPECIAL_PRESCRIPTION_MAX_FEE} value={form.minimum ?? ''} onChange={(e) => setForm({ ...form, minimum: e.target.value ? Number(e.target.value) : null })}/></label>}
      {form.feeMode === 'RANGE' && <label>最高挂号费 <input type="number" min={1} max={SPECIAL_PRESCRIPTION_MAX_FEE} value={form.maximum ?? ''} onChange={(e) => setForm({ ...form, maximum: e.target.value ? Number(e.target.value) : null })}/></label>}
      <p>按近 14 天日均 {averageClaims} 人估算：{estimate.expected} 挂号费（{estimate.min}–{estimate.max}）</p>
      <label><input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })}/> 启用</label>
      <button type="button" onClick={() => void save()}>保存特别处方</button>
      {form.revision > 0 && form.dateKey > today && <button type="button" onClick={() => void remove()}>删除未生效处方</button>}
    </fieldset>
    {form.revision > 0 && <div className="space-y-2">
      <p>配置版本 {form.revision}{form.updatedAt && ' · 修改于 ' + timeLabel(form.updatedAt)}{form.updatedBy && ' · 操作人 ' + form.updatedBy}</p>
      <div className="flex flex-wrap gap-3">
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
    </div>}
  </section>
}
