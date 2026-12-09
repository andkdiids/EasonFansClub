'use client'

import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from 'react'
import {
  ENTERTAINMENT_PRESETS, entertainmentBackground, entertainmentPalette, hexFromHsv, hexFromRgb,
  hsvFromHex, readHex, rgbFromHex, type HexColor, type HSV, type RGB,
} from '@/lib/entertainment-theme'
import { useEntertainmentTheme } from './EntertainmentThemeFrame'

function PaletteIcon() {
  return <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3a9 9 0 1 0 0 18h1.2a1.9 1.9 0 0 0 1.25-3.33 1.65 1.65 0 0 1 1.09-2.88H18c2 0 3-1.54 3-3.29C21 6.81 16.97 3 12 3Z" /><path d="M7.5 11.5h.01M10 7.75h.01m4.25.15h.01m3.2 3.15h.01" strokeWidth="2.6" /></svg>
}

const query = '(max-width: 767px)'
const rgbLabels = ['R', 'G', 'B']
const hsvLabels = ['色相', '饱和度', '明度']

export function EntertainmentThemeSettings() {
  const controls = useEntertainmentTheme()
  const [open, setOpen] = useState(false)
  const [mobile, setMobile] = useState(false)
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const flush = controls?.flush
  const [hex, setHex] = useState<string>('')
  const [rgb, setRgb] = useState<string[]>(['', '', ''])
  const [hsv, setHsv] = useState<HSV>([0, 0, 0])
  const [mode, setMode] = useState<'preset' | 'custom'>('preset')
  const [error, setError] = useState<string | null>(null)

  function loadColor(color: HexColor) {
    setHex(color)
    setRgb(rgbFromHex(color).map(String))
    setHsv(hsvFromHex(color))
    setError(null)
  }

  useEffect(() => {
    const breakpoint = window.matchMedia(query)
    const update = () => setMobile(breakpoint.matches)
    update()
    if (breakpoint.addEventListener) breakpoint.addEventListener('change', update)
    else breakpoint.addListener(update)
    return () => {
      if (breakpoint.removeEventListener) breakpoint.removeEventListener('change', update)
      else breakpoint.removeListener(update)
    }
  }, [])

  useEffect(() => {
    if (!open || !panel.current) return
    const dialog = panel.current
    if (mobile && typeof dialog.showModal === 'function') dialog.showModal()
    else dialog.setAttribute('open', '')
    const previous = document.body.style.overflow
    if (mobile) document.body.style.overflow = 'hidden'
    closeButton.current?.focus({ preventScroll: true })
    const onOutside = (event: PointerEvent) => {
      if (!mobile && event.target instanceof Node && !container.current?.contains(event.target)) {
        setOpen(false)
        flush?.()
      }
    }
    document.addEventListener('pointerdown', onOutside)
    return () => {
      if (mobile) document.body.style.overflow = previous
      if (typeof dialog.close === 'function') dialog.close(); else dialog.removeAttribute('open')
      document.removeEventListener('pointerdown', onOutside)
    }
  }, [flush, mobile, open])

  if (!controls) return null
  const { apply, theme, status } = controls

  function close() {
    setOpen(false)
    flush?.()
    trigger.current?.focus({ preventScroll: true })
  }

  function commitColor(value: HexColor, immediate: boolean, selection?: HSV) {
    setHex(value)
    setRgb(rgbFromHex(value).map(String))
    setHsv(selection ?? hsvFromHex(value))
    setMode('custom')
    setError(null)
    apply(value, immediate)
  }

  function updateHex(value: string, immediate = false) {
    setHex(value)
    const valid = readHex(value)
    if (valid && (immediate || /^#?[0-9a-f]{6}$/i.test(value))) commitColor(valid, immediate)
    else setError(immediate ? '请输入有效的 HEX 颜色。' : null)
  }

  function updateRgb(next: string[], immediate = false) {
    setRgb(next)
    if (next.every((value) => /^\d{1,3}$/.test(value) && Number(value) <= 255)) {
      const color = hexFromRgb(next.map(Number) as RGB)
      commitColor(color, immediate)
      setRgb(next)
    } else setError(immediate ? 'RGB 各项须为 0–255。' : null)
  }

  function onKeys(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
    }
    if (event.key !== 'Tab' || !mobile) return
    const items = panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)')
    if (!items?.length) return
    if (event.shiftKey && document.activeElement === items[0]) {
      event.preventDefault()
      items[items.length - 1].focus()
    } else if (!event.shiftKey && document.activeElement === items[items.length - 1]) {
      event.preventDefault()
      items[0].focus()
    }
  }

  const isCustom = theme?.startsWith('#') ?? false
  return <div className="ent-theme-entry" ref={container}>
    <button type="button" ref={trigger} className="ent-theme-trigger" aria-label="主题配色" title="主题配色" aria-haspopup="dialog" aria-expanded={open}
      onClick={() => {
        if (open) { close(); return }
        loadColor(entertainmentBackground(theme))
        setMode(isCustom ? 'custom' : 'preset')
        setOpen(true)
      }}><PaletteIcon /></button>
    {open && <>
      <div className="ent-theme-overlay" aria-hidden="true" onClick={close} />
      <dialog ref={panel} className="ent-theme-panel" aria-labelledby={id} aria-modal={mobile || undefined}
        onKeyDown={onKeys} onClick={(event) => { if (mobile && event.target === event.currentTarget) close() }} onCancel={(event) => { event.preventDefault(); close() }}>
        <header className="ent-theme-panel-header">
          <h2 id={id}>主题配色</h2>
          <button type="button" ref={closeButton} aria-label="关闭主题配色" onClick={close}>×</button>
        </header>
        <div className="ent-theme-modes" role="group" aria-label="配色方式">
          <button type="button" aria-pressed={mode === 'preset'} onClick={() => setMode('preset')}>预设主题</button>
          <button type="button" aria-pressed={mode === 'custom'} onClick={() => { loadColor(entertainmentBackground(theme)); setMode('custom') }}>自定义颜色</button>
        </div>
        {mode === 'preset' ? <div className="ent-theme-presets">
          {ENTERTAINMENT_PRESETS.map((preset) => {
            const value = preset.id === 'classic' ? null : preset.id
            const isSelected = value === theme
            const preview = entertainmentPalette(value)
            const style = { '--choice-bg': preset.color, '--choice-card': preview.card, '--choice-ink': preview.foreground, '--choice-accent': preset.id === 'classic' ? '#54dba4' : preview.accent } as CSSProperties
            return <button type="button" key={preset.id} style={style} aria-pressed={isSelected} onClick={() => { loadColor(preset.color); apply(value) }}>
              <i aria-hidden="true"><b /><b /></i><strong>{preset.label}</strong>{isSelected && <span aria-hidden="true">✓</span>}
            </button>
          })}
        </div> : <div className="ent-theme-custom">
          <label className="ent-theme-color-preview"><input type="color" aria-label="选择背景颜色" value={hexFromHsv(hsv)} onInput={(event) => {
            const value = readHex(event.currentTarget.value)
            if (value) commitColor(value, false)
          }} onChange={(event) => {
            if (event.nativeEvent.type !== 'change') return
            const value = readHex(event.currentTarget.value)
            if (value) commitColor(value, true)
          }} /><span>背景预览</span></label>
          <div className="ent-theme-hsv">
            {hsvLabels.map((label, index) => <label key={label}>
              <span>{label}</span>
              <input type="range" aria-label={label} min="0" max={index === 0 ? 359 : 100} value={Math.round(hsv[index])}
                onChange={(event) => {
                  const next = [...hsv] as HSV
                  next[index] = Number(event.target.value)
                  commitColor(hexFromHsv(next), false, next)
                }} />
              <output>{Math.round(hsv[index])}{index === 0 ? '°' : '%'}</output>
            </label>)}
          </div>
          <form className="ent-theme-fields" onSubmit={(event: FormEvent) => {
            event.preventDefault()
            if (event.currentTarget.contains(document.activeElement) && document.activeElement?.getAttribute('aria-label') === 'HEX') updateHex(hex, true)
            else updateRgb(rgb, true)
          }}>
            <label className="ent-theme-hex">HEX<input aria-label="HEX" autoCapitalize="none" spellCheck={false} maxLength={7} value={hex}
              onChange={(event) => updateHex(event.target.value)} onBlur={() => updateHex(hex, true)} /></label>
            <div className="ent-theme-rgb">
              {rgbLabels.map((label, index) => <label key={label}>{label}<input aria-label={label} inputMode="numeric" maxLength={3} value={rgb[index]}
                onChange={(event) => updateRgb(rgb.map((val, i) => i === index ? event.target.value : val))}
                onBlur={() => updateRgb(rgb, true)} /></label>)}
            </div>
          </form>
          {error && <small className="ent-theme-error" role="alert">{error}</small>}
        </div>}
        <footer className="ent-theme-panel-footer">
          <span aria-live="polite">{status === 'saving' ? '正在同步…' : status === 'error' ? '主题同步失败' : null}</span>
          {status === 'error' && <button type="button" onClick={flush}>重试</button>}
          <button type="button" onClick={() => { loadColor(entertainmentBackground(null)); setMode('preset'); apply(null) }}>恢复默认主题</button>
        </footer>
      </dialog>
    </>}
  </div>
}
