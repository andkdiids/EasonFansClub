'use client'

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { DailyPrescriptionTheme } from '@/lib/daily-prescription-theme'
import type { PrescriptionArtworkData } from '@/lib/prescription-canvas'
import { PrescriptionArtwork } from './PrescriptionArtwork'

type Ink = 'normal' | 'light' | 'medium'

export function prescriptionInkLevel(chance: number): Ink {
  return chance < .65 ? 'normal' : chance < .90 ? 'light' : 'medium'
}

function Vinyl({ fill }: { fill: string }) {
  return <g className="rx-printer-vinyl">
    <circle cx="145" cy="104" r="69" fill={fill} stroke="#293140" strokeWidth="2"/>
    {[62, 57, 52, 47, 42, 37, 32, 27].map((r) => <circle key={r} cx="145" cy="104" r={r} fill="none" stroke="#748092" strokeWidth=".75" opacity=".46"/>)}
    <path d="M102 70a55 55 0 0 1 64-17M115 149a54 54 0 0 0 67-3" fill="none" stroke="#a8b4c3" strokeWidth="3" opacity=".23"/>
    <circle cx="145" cy="104" r="23" fill="#d7ac73"/>
    <circle cx="145" cy="104" r="18.5" fill="#192b40" stroke="#f0cf9c" strokeWidth=".8"/>
    <path d="M136 104h4l3-6 4 11 3-5h5" fill="none" stroke="#f5dcb0" strokeWidth="1.5" strokeLinecap="round" />
    <circle cx="145" cy="104" r="2" fill="#fbe3b4"/>
  </g>
}

export function PrinterChassis() {
  const tag = useId()
  const paint = (name: string) => 'url(#' + tag + name + ')'
  return <svg aria-hidden="true" focusable="false" className="rx-printer-chassis" viewBox="0 0 480 258">
    <defs>
      <linearGradient id={tag + 'case'} x2=".3" y2="1" gradientUnits="objectBoundingBox"><stop stopColor="#fff7e6"/><stop offset=".57" stopColor="#f1e2c5"/><stop offset="1" stopColor="#bca88a"/></linearGradient>
      <linearGradient id={tag + 'navy'} x2=".25" y2="1" gradientUnits="objectBoundingBox"><stop stopColor="#42566b"/><stop offset=".56" stopColor="#22364d"/><stop offset="1" stopColor="#142234"/></linearGradient>
      <linearGradient id={tag + 'glass'} x2=".2" y2="1" gradientUnits="objectBoundingBox"><stop stopColor="#e6f0e9" stopOpacity=".9"/><stop offset=".35" stopColor="#8ea8ad" stopOpacity=".6"/><stop offset="1" stopColor="#263b50" stopOpacity=".3"/></linearGradient>
      <linearGradient id={tag + 'brass'} x2=".3" y2="1" gradientUnits="objectBoundingBox"><stop stopColor="#fff1c5"/><stop offset=".55" stopColor="#d1a574"/><stop offset="1" stopColor="#986a48"/></linearGradient>
      <radialGradient id={tag + 'vinyl'}><stop stopColor="#243448"/><stop offset=".72" stopColor="#1a2230"/><stop offset=".85" stopColor="#354256"/><stop offset="1" stopColor="#131f2b"/></radialGradient>
      <radialGradient id={tag + 'shadow'}><stop stopColor="#0b1725" stopOpacity=".48"/><stop offset="1" stopColor="#0b1725" stopOpacity="0"/></radialGradient>
    </defs>
    <ellipse cx="241" cy="244" rx="219" ry="14" fill={paint('shadow')}/>
    <path d="M74 220h41v19q0 7-7 7H81q-7 0-7-7zm290 0h41v19q0 7-7 7h-27q-7 0-7-7z" fill={paint('brass')} stroke="#5c4d44" strokeWidth="2"/>
    <path d="M41 121 66 57q6-14 25-16h280q21 0 35 15l34 65v82q0 32-30 32H67q-31 0-32-29v-64q0-13 6-21Z" fill={paint('case')} stroke="#aa9577" strokeWidth="2"/>
    <path d="m53 120 23-54q4-12 23-13h273q15 0 26 13l28 54Z" fill={paint('navy')} stroke="#ffefd0" strokeWidth="2"/>
    <path d="M61 155h358v45q0 19-20 19H80q-19 0-19-19z" fill={paint('navy')} stroke="#aa9577" strokeWidth="2"/>
    <path d="M38 139q0-21 22-21h360q19 0 19 21v9H38z" fill={paint('case')}/>
    <g transform="translate(22 30) scale(.84 .62)">
      <ellipse cx="147" cy="109" rx="75" ry="72" fill="#0e1c2a"/>
      <Vinyl fill={paint('vinyl')}/>
      <path d="M208 50h13v22l-24 40" fill="none" stroke={paint('brass')} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round"/>
      <path d="m194 110-4 7" stroke="#f2d7a0" strokeWidth="8" strokeLinecap="round"/>
      <circle cx="220" cy="55" r="10" fill={paint('brass')} stroke="#695545" strokeWidth="2"/>
    </g>
    <path d="M262 104V56q0-30 31-35h66q26 4 31 29l10 54Z" fill={paint('glass')} stroke="#e4d2ab" strokeWidth="1.5"/>
    <path d="M272 56q2-25 26-27h52" fill="none" stroke="#fbfffa" strokeOpacity=".42" strokeWidth="3" strokeLinecap="round"/>
    <path d="M252 100q0-6 8-6h138q8 0 8 6v9H252Z" fill={paint('brass')} stroke="#655745"/>
    <g className="rx-printer-glow">
      <path d="M281 50h96m-96 8h96m-96 8h96m-96 8h96m-96 8h96" fill="none" stroke="#ffdda3" strokeWidth=".9" opacity=".75"/>
      <path d="M315 82c16-11 17-22 12-34-5 1-8 7-6 13l9 24c3 9-10 13-11 5m8-22c-14-7-23 8-13 14 10 6 21-5 12-10-4-3-11 1-8 6" fill="none" stroke="#fff0c7" strokeWidth="2.2" strokeLinecap="round"/>
      {[7,14,23,17,10].map((h, i) => <rect key={i} className="rx-printer-meter" x={348 + i * 5} y={81 - h} height={h} width="2.4" rx="1.2" fill="#ffedb7" />)}
    </g>
    <path d="M50 145h380" stroke="#9c896b" strokeWidth="1"/>
    <rect x="141" y="128" width="198" height="21" rx="4" fill={paint('brass')} stroke="#af906b"/>
    <circle cx="149" cy="138" r="1.3" fill="#79624d"/><circle cx="331" cy="138" r="1.3" fill="#79624d"/>
    <text x="240" y="142" textAnchor="middle" fill="#21364a" fontSize="11" fontWeight="750" letterSpacing="2">私家E院 · 每日处方</text>
    <text x="77" y="175" fill="#ebd5ac" fontSize="6.4" fontFamily="monospace" letterSpacing="1">ECFC / RX</text>
    <path d="M78 190h36m-36 5h36m-36 5h26" stroke="#a38e74" strokeWidth="1" strokeLinecap="round"/>
    <circle cx="395" cy="179" r="13" fill="#112135" stroke="#a38662"/><circle cx="395" cy="179" r="9" fill={paint('brass')}/>
    <path d="m395 176 3-3" stroke="#695647" strokeWidth="1.2" strokeLinecap="round"/>
    <rect x="93" y="187" width="294" height="25" rx="7" fill="#0a141f" stroke="#826d56"/>
    <path d="M141 174h198" stroke="#604f38" strokeWidth="4" strokeLinecap="round"/>
    <path className="rx-printer-light" d="M141 174h198" stroke="#ffdc94" strokeWidth="2" strokeLinecap="round"/>
  </svg>
}

function InkVariation({ level, seed }: { level: Ink; seed: number }) {
  if (level === 'normal') return null
  // Only touch the song heading: UID/date are above it and body/reward/number are below.
  const count = level === 'light' ? 11 : 23
  return <svg aria-hidden="true" className="rx-printer-ink" viewBox="0 0 1080 1536" data-printer-ink={level}>
    {Array.from({ length: count }, (_, index) => {
      const spread = Math.min(650, 180 + index * 25)
      const x = 75 + ((seed + index * 53) % spread)
      const y = 368 + ((seed + index * 17) % 29)
      return <rect key={index} x={x} y={y} width={13 + ((seed + index * 5) % 35)} height={index % 4 === 0 ? 3 : 1.7} fill="#fff" opacity={level === 'light' ? .33 : .58}/>
    })}
  </svg>
}

type PrintJob = { code: string; origin: 'claim' | 'reprint'; run: number; phase: 'retracting' | 'starting' | 'printing' | 'completed'; ink: Ink; seed: number }

function inkForRun() {
  return { ink: prescriptionInkLevel(Math.random()), seed: Math.floor(Math.random() * 65536) }
}

export function MusicPrescriptionPrinter({ data, theme, claiming = false, claimCode, onClaimPrinted, children }: Readonly<{
  data: PrescriptionArtworkData | null
  theme: DailyPrescriptionTheme
  claiming?: boolean
  claimCode?: string
  onClaimPrinted?: (code: string) => void
  children?: ReactNode
}>) {
  const code = data?.prescriptionCode || ''
  const sheet = code + ':' + theme
  const [job, setJob] = useState<PrintJob | null>(null)
  const [readySheet, setReadySheet] = useState('')
  const [failedSheet, setFailedSheet] = useState('')
  const [retry, setRetry] = useState(0)
  const onArtworkStatus = useCallback((state: 'ready' | 'failed') => {
    setReadySheet(state === 'ready' ? sheet : '')
    setFailedSheet(state === 'failed' ? sheet : '')
  }, [sheet])
  const [screenActive, setScreenActive] = useState(true)
  const [reducedMotion, setReducedMotion] = useState(false)
  const deliveredClaim = useRef('')
  const active = code && job?.code === code ? job : null
  const requiresFirstPrint = !!code && claimCode === code && active?.origin !== 'claim'
  const ready = !!data && readySheet === sheet
  const failed = !!data && failedSheet === sheet
  // A new POST ticket is a closed gate even before effects run. Existing GET data
  // is already printed; neither storage nor canvas readiness may consume a ticket.
  const phase = claiming && !data ? 'claiming' : !data ? 'idle'
    : requiresFirstPrint ? 'claimed' : active?.phase ?? (ready ? 'completed' : 'idle')
  const busy = phase === 'claimed' || phase === 'retracting' || phase === 'starting' || phase === 'printing'

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const updateMotion = () => setReducedMotion(query.matches)
    const updateFocus = () => setScreenActive(!document.hidden && document.hasFocus())
    updateFocus()
    updateMotion()
    query.addEventListener('change', updateMotion)
    document.addEventListener('visibilitychange', updateFocus)
    window.addEventListener('focus', updateFocus)
    window.addEventListener('blur', updateFocus)
    return () => {
      query.removeEventListener('change', updateMotion)
      document.removeEventListener('visibilitychange', updateFocus)
      window.removeEventListener('focus', updateFocus)
      window.removeEventListener('blur', updateFocus)
    }
  }, [])

  useEffect(() => {
    if (!requiresFirstPrint || !ready || !screenActive) return
    const noMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const ink = inkForRun()
    setJob((current) => current?.code === code && current.origin === 'claim' ? current : {
      code, origin: 'claim', run: (current?.run ?? 0) + 1, phase: noMotion ? 'completed' : 'starting', ...ink,
    })
  }, [code, requiresFirstPrint, ready, screenActive])

  useEffect(() => {
    if (reducedMotion) setJob((current) => current && current.phase !== 'completed' ? { ...current, phase: 'completed' } : current)
  }, [reducedMotion])

  useEffect(() => {
    if (active?.origin === 'claim' && active.phase === 'completed' && claimCode === code && deliveredClaim.current !== code) {
      deliveredClaim.current = code
      onClaimPrinted?.(code)
    }
  }, [active, claimCode, code, onClaimPrinted])

  function reprint() {
    if (!ready || phase !== 'completed') return
    const noMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const ink = inkForRun()
    setJob((current) => current?.code === code && current.phase !== 'completed' ? current : {
      code, origin: 'reprint', run: (current?.run ?? 0) + 1, phase: noMotion ? 'completed' : 'retracting', ...ink,
    })
  }

  function advance(expected: PrintJob['phase'], next: PrintJob['phase']) {
    if (!active) return
    setJob((current) => current?.code === code && current.run === active.run && current.phase === expected ? { ...current, phase: next } : current)
  }

  return <section className="rx-printer" data-printer-phase={phase} data-printer-run={job?.run ?? 0} data-printer-paused={!screenActive} aria-label="每日处方音乐打印机">
    <div className="rx-printer-bench">
      <div className="rx-printer-stage">
        <PrinterChassis />
        <div className="rx-printer-bay" inert={phase !== 'completed'} aria-hidden={phase !== 'completed'}>
          {data ? <div className="rx-printer-feed" data-printer-ready={ready} aria-busy={busy}
            onAnimationStart={(event) => {
              if (event.target === event.currentTarget && event.animationName === 'rx-printer-reveal') advance('starting', 'printing')
            }}
            onAnimationEnd={(event) => {
              if (event.target !== event.currentTarget) return
              if (event.animationName === 'rx-printer-retract') advance('retracting', 'starting')
              if (event.animationName === 'rx-printer-reveal') advance('printing', 'completed')
            }}>
            <div className="rx-printer-sheet">
              <PrescriptionArtwork key={sheet + ':' + retry} data={data} theme={theme} scale={.60} className="prescription-issued-artwork" onStatus={onArtworkStatus}/>
              {ready && theme === 'CLINIC_MINIMAL' && active && phase !== 'retracting' ? <InkVariation level={active.ink} seed={active.seed}/> : null}
            </div>
          </div> : null}
        </div>
      </div>
    </div>
    <div className="rx-printer-controls">
      <span className="rx-printer-status" role="status">
        {phase === 'claiming' ? '正在领取处方…' : phase === 'retracting' ? '正在收回处方纸…' : phase === 'starting' ? '唱盘启动中…'
          : phase === 'printing' ? '正在打印…' : phase === 'completed' ? '打印完成 · 待机'
            : failed ? '暂时无法生成处方纸' : data ? '正在准备处方纸…' : '音乐打印机 · 待机'}
      </span>
      {failed ? <button type="button" className="daily-prescription-action" onClick={() => {
        setFailedSheet('')
        setRetry((previous) => previous + 1)
      }}>重试生成处方纸</button> : phase === 'completed' || active?.origin === 'reprint'
        ? <button type="button" className="daily-prescription-action" disabled={busy || !ready} onClick={reprint}>重新打印</button>
        : !data ? children : null}
    </div>
  </section>
}
