'use client'

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { AngelGiftCdStage, CdPrizeDetails, type CdInspectSelection } from '@/components/AngelGiftCdStage'
import { AngelGiftImageUploader } from '@/components/AngelGiftImageUploader'
import { createCdAudio } from '@/components/angel-gift-cd-audio'
import { cdTierLabel, cdTiers, DEFAULT_CD_SLEEVE, isVisibleCdPrize, parseCdVisual, readCdVisual, type CdPrize, type CdShelfTheme, type CdSleeve, type CdTier, type CdVisualConfig } from '@/lib/angel-gift-cd'
import css from './angelGiftCdAdmin.module.css'

type AdminPrize = {
  id: string; type: string; name: string | null; weight: number; enabled: boolean; isHidden: boolean; rewardAmount: number | null;
  calculatedProbability: number; quantity: number; badge: { id: string; name: string; iconUrl: string | null; visibility: string; motionAssetId?: string | null; acquisitionDescription?: string | null; isEnabled?: boolean; isActive?: boolean } | null
}
type Props = { campaignId: string; title: string; cdVisual: unknown; revision: string; prizes: AdminPrize[]; probabilityPublic: boolean }
const numbers = [
  ['brightness','灯光亮度',.25,1.5,.05],['coverSize','CD 尺寸比例',.75,1.2,.05],['density','同屏 CD 密度',3,7,1],['idleInterval','待机翻阅间隔（毫秒）',2200,15000,100],
  ['flipMs','快速翻阅（毫秒）',320,1400,10],['extractMs','抽出（毫秒）',360,1200,10],['chargeMs','白光预热（毫秒）',400,1100,10],
  ['openMs','开盒（毫秒）',360,1200,10],['launchMs','唱片及奖品冲出（毫秒）',430,1200,10],['settleMs','最后停留（毫秒）',180,600,10],
  ['goldHoldMs','出金专属蓄光（毫秒）',350,1250,10],['spin','光碟转速',.25,2,.05],
] as const
const toggles = [['dust','环境浮尘'],['particles','抽奖粒子'],['meteor','流星'],['galaxy','星光漩涡'],['sound','允许音效']] as const
const colorFields = [['background','背景色'],['light','环境灯光色'],['accent','架体强调色']] as const
const sleeveText = [['album','专辑名称',100],['song','歌曲名称',100]] as const

export function AngelGiftCdAdmin({ campaignId, title, cdVisual, revision, prizes, probabilityPublic }: Props) {
  const [form, setForm] = useState(() => readCdVisual(cdVisual))
  const [base, setBase] = useState(revision)
  const [expanded, setExpanded] = useState(false)
  const [selected, setSelected] = useState(prizes[0]?.id ?? '')
  const [draw, setDraw] = useState<CdPrize[] | null>(null)
  const [details, setDetails] = useState<CdInspectSelection | null>(null)
  const [sound, setSound] = useState(false)
  const [skip, setSkip] = useState(false)
  const [reduced, setReduced] = useState(false)
  const [uploads, setUploads] = useState(0)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const nextKey = useRef(0)
  const [audio] = useState(createCdAudio)
  useEffect(() => () => audio.close(), [audio])
  useEffect(() => {
    if (!expanded) return
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => setReduced(query.matches)
    sync()
    if (query.addEventListener) query.addEventListener('change', sync)
    else query.addListener(sync)
    return () => { if (query.removeEventListener) query.removeEventListener('change', sync); else query.removeListener(sync) }
  }, [expanded])

  const preview = useMemo<CdPrize[]>(() => prizes.filter((prize) => isVisibleCdPrize(prize) && (prize.type !== 'BADGE' || prize.badge?.isActive && prize.badge?.isEnabled)).map((prize) => ({
    id: prize.id, type: prize.type, title: prize.name || prize.badge?.name || `${prize.rewardAmount ?? 0} 挂号费`, quantity: prize.quantity,
    image: prize.badge?.iconUrl, badgeId: prize.badge?.id, motion: Boolean(prize.badge?.motionAssetId), description: prize.badge?.acquisitionDescription,
    rewardAmount: prize.rewardAmount, probability: probabilityPublic ? prize.calculatedProbability : null, sleeve: form.sleeves[prize.id],
  })), [form.sleeves, prizes, probabilityPublic])
  const sleeve = form.sleeves[selected] ?? DEFAULT_CD_SLEEVE
  const theme = form.theme

  function setTheme<K extends keyof CdShelfTheme>(field: K, value: CdShelfTheme[K]) {
    setForm((old) => ({ ...old, theme: { ...old.theme, [field]: value } }))
    setStatus('')
  }
  function setSleeve<K extends keyof CdSleeve>(field: K, value: CdSleeve[K]) {
    if (!selected) return
    setForm((old) => ({ ...old, sleeves: { ...old.sleeves, [selected]: { ...sleeve, [field]: value } } }))
    setStatus('')
  }
  function setTier<K extends keyof CdShelfTheme['tiers'][CdTier]>(tier: CdTier, field: K, value: CdShelfTheme['tiers'][CdTier][K]) {
    setForm((old) => ({ ...old, theme: { ...old.theme, tiers: { ...old.theme.tiers, [tier]: { ...old.theme.tiers[tier], [field]: value } } } }))
    setStatus('')
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (saving || uploads) return
    setSaving(true)
    setStatus('')
    setError('')
    try {
      const config: CdVisualConfig = parseCdVisual(form)
      const response = await fetch('/api/admin/angel-gift/campaigns/' + encodeURIComponent(campaignId) + '/cd-visual', {
        method: 'PATCH', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config, revision: base }),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok || !payload?.ok) throw new Error(typeof payload?.message === 'string' ? payload.message : '视觉配置未保存。')
      setBase(payload.data.revision)
      setStatus('本期视觉已保存。奖池概率与发放规则未改动。')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '视觉配置未保存。')
    } finally {
      setSaving(false)
    }
  }
  function simulate(count: 1 | 5 | 10, tier?: CdTier, showImmediately = false) {
    if (!preview.length) return
    if (sound && theme.sound && !reduced) audio.prepare()
    const selectedPrize = preview.find((prize) => prize.id === selected) || preview[0]
    nextKey.current++
    const demo = Array.from({ length: count }, (_, index): CdPrize => {
      const prize = count === 1 ? selectedPrize : preview[index % preview.length]
      return { ...prize, rarity: tier ?? (index < 4 ? cdTiers[index] : prize.sleeve?.rarity ?? 'white'), id: `cd-preview-${nextKey.current}-${index}` }
    })
    setDraw(showImmediately || skip || reduced ? null : demo)
    setResults(showImmediately || skip || reduced ? demo : null)
  }
  const [results, setResults] = useState<CdPrize[] | null>(null)
  const finish = () => { setDraw(null); setResults(draw) }

  return <details className={css.panel} onToggle={(event) => { setExpanded(event.currentTarget.open); if (!event.currentTarget.open) { setDraw(null); setResults(null); setDetails(null); audio.close() } }}>
    <summary><strong>CD 收藏架视觉配置</strong><span>本期主题、奖品封面与动画预览</span></summary>
    {expanded ? <div className={css.body}>
      <div className={css.preview}>
        <p className={css.meta}>管理员预览 · 不扣挂号费、不产生抽奖记录、不发放奖励</p>
        <AngelGiftCdStage key={campaignId} title={title} prizes={preview} theme={theme} draw={draw} reduced={reduced} paused={Boolean(details)} admin audio={audio} sound={sound && theme.sound} onComplete={finish} onDetails={setDetails} />
        <div className={css.actions}>
          {cdTiers.map((tier) => <button key={tier} type="button" data-preview-tier={tier} className="admin-secondary-button" onClick={() => simulate(1, tier)} disabled={!preview.length || !!draw}>{cdTierLabel[tier]}单抽</button>)}
          <button type="button" className="admin-secondary-button" onClick={() => simulate(5)} disabled={!preview.length || !!draw}>五连预览</button>
          <button type="button" className="admin-secondary-button" onClick={() => simulate(10)} disabled={!preview.length || !!draw}>十连预览</button>
          {draw ? <button type="button" className="admin-secondary-button" onClick={finish}>跳过揭晓</button> : <label><input type="checkbox" checked={skip || reduced} disabled={reduced} onChange={(event) => setSkip(event.target.checked)} />跳过动画</label>}
          <label><input type="checkbox" checked={sound} onChange={(event) => { setSound(event.target.checked); if (event.target.checked) audio.prepare(); else audio.close() }} />试听原创音效</label>
        </div>
        {results ? <section className={css.results} aria-label="模拟揭晓结果">
          <div><strong>本次动画预览结果</strong><button type="button" className="admin-secondary-button" onClick={() => setResults(null)}>返回收藏架</button></div>
          <ol>{results.map((prize) => <li key={prize.id}>{prize.title} · {cdTierLabel[prize.rarity ?? 'white']}</li>)}</ol>
        </section> : null}
        {details ? <CdPrizeDetails selection={details} reduced={reduced} admin onClose={() => setDetails(null)} /> : null}
      </div>
      <form onSubmit={(event) => void save(event)} className={css.form}>
        <fieldset><legend>收藏架与主题</legend>
          <div className={css.fields}>
            <label>收藏架材质<select className="admin-form-input" value={theme.material} onChange={(event) => setTheme('material', event.target.value as CdShelfTheme['material'])}><option value="walnut">暖色胡桃木</option><option value="cherry">琥珀樱桃木</option><option value="ebonized">黑染木</option></select></label>
            <label>收藏架铭牌<input className="admin-form-input" placeholder="留空使用主题名称" maxLength={48} value={theme.label} onChange={(event) => setTheme('label', event.target.value)} /></label>
            {colorFields.map(([key, label]) => <label key={key}>{label}<input aria-label={label} type="color" value={theme[key]} onChange={(event) => setTheme(key, event.target.value)} /></label>)}
            {numbers.slice(0, 4).map(([key, label, min, max, step]) => <label key={key}>{label}<input className="admin-form-input" type="number" min={min} max={max} step={step} value={theme[key]} onChange={(event) => { if (event.target.value !== '') setTheme(key, Number(event.target.value)) }} required /></label>)}
          </div>
          <div className={css.images}>
            <div><span>背景素材</span><AngelGiftImageUploader value={theme.backgroundImage || null} onChange={(value) => setTheme('backgroundImage', value || '')} onUploadingChange={(active) => setUploads((count) => count + (active ? 1 : -1))} /></div>
            <div><span>神秘 CD 封面</span><AngelGiftImageUploader value={theme.mysteryCover || null} onChange={(value) => setTheme('mysteryCover', value || '')} onUploadingChange={(active) => setUploads((count) => count + (active ? 1 : -1))} /></div>
          </div>
        </fieldset>
        <fieldset><legend>奖品 CD 封面</legend>
          <div className={css.fields}>
            <label>本期奖品<select className="admin-form-input" value={selected} onChange={(event) => setSelected(event.target.value)}><option value="" disabled>选择奖品</option>{prizes.map((prize) => <option key={prize.id} value={prize.id}>{prize.name || prize.badge?.name || `${prize.rewardAmount} 挂号费`}{prize.isHidden ? '（隐藏，不进入收藏架）' : ''}</option>)}</select></label>
            {selected ? <>
              <label>动画稀有度<select className="admin-form-input" value={sleeve.rarity} onChange={(event) => setSleeve('rarity', event.target.value as CdTier)}>{cdTiers.map((tier) => <option key={tier} value={tier}>{cdTierLabel[tier]}</option>)}</select></label>
              <label>陈列排序<input className="admin-form-input" value={sleeve.order} type="number" min={-10000} max={10000} step={1} onChange={(event) => { if (event.target.value !== '') setSleeve('order', Number(event.target.value)) }} /></label>
              {sleeveText.map(([key, label, limit]) => <label key={key}>{label}<input className="admin-form-input" value={sleeve[key]} maxLength={limit} onChange={(event) => setSleeve(key, event.target.value)} /></label>)}
            </> : null}
          </div>
          {selected ? <div className={css.images}><div><span>唱片封面（没有现成专辑图时使用默认设计）</span><AngelGiftImageUploader key={selected} value={sleeve.background.startsWith('#') ? null : sleeve.background || null} onChange={(value) => setSleeve('background', value || '')} onUploadingChange={(active) => setUploads((count) => count + (active ? 1 : -1))} disabled={Boolean(uploads)} /></div></div> : null}
        </fieldset>
        <fieldset><legend>动画时间及特效</legend>
          <div className={css.fields}>
            {numbers.slice(4).map(([key, label, min, max, step]) => <label key={key}>{label}<input className="admin-form-input" type="number" min={min} max={max} step={step} value={theme[key]} onChange={(event) => { if (event.target.value !== '') setTheme(key, Number(event.target.value)) }} required /></label>)}
          </div>
          <div className={css.actions}>{toggles.map(([key, label]) => <label key={key}><input type="checkbox" checked={theme[key]} onChange={(event) => setTheme(key, event.target.checked)} />{label}</label>)}</div>
          <div className={css.tiers}>{cdTiers.map((tier) => <fieldset key={tier}><legend>{cdTierLabel[tier]}</legend><label>光晕色<input aria-label={cdTierLabel[tier] + '光晕色'} type="color" value={theme.tiers[tier].color} onChange={(event) => setTier(tier, 'color', event.target.value)} /></label><label>光效强度<input className="admin-form-input" type="number" min=".15" max="1" step=".01" value={theme.tiers[tier].intensity} onChange={(event) => { if (event.target.value !== '') setTier(tier, 'intensity', Number(event.target.value)) }} /></label><label>额外停留（毫秒）<input className="admin-form-input" type="number" min="0" max="400" step="10" value={theme.tiers[tier].extraMs} onChange={(event) => { if (event.target.value !== '') setTier(tier, 'extraMs', Number(event.target.value)) }} /></label></fieldset>)}</div>
        </fieldset>
        <div className={css.actions}><button type="submit" className="admin-secondary-button" disabled={saving || !!uploads}>{saving ? '正在保存…' : '保存本期视觉配置'}</button><span>不会更改奖品权重、价格或发放规则。</span></div>
        {status ? <p role="status" className={css.meta}>{status}</p> : null}
        {error ? <p role="alert" className={css.error}>{error}</p> : null}
      </form>
    </div> : null}
  </details>
}
