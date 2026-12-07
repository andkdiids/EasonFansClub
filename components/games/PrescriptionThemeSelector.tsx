'use client'

import { createPortal } from 'react-dom'
import { useEffect, useState } from 'react'
import { PrescriptionArtwork } from './PrescriptionArtwork'
import type { PrescriptionArtworkData } from '@/lib/prescription-canvas'
import {
  DAILY_PRESCRIPTION_THEMES,
  DAILY_PRESCRIPTION_THEME_META,
  type DailyPrescriptionTheme,
} from '@/lib/daily-prescription-theme'

type Props = Readonly<{
  accountTheme: DailyPrescriptionTheme
  previewTheme: DailyPrescriptionTheme
  sample: PrescriptionArtworkData | null
  saving: boolean
  error: string
  onPreview: (theme: DailyPrescriptionTheme) => void
  onSave: (theme: DailyPrescriptionTheme) => void
  onRevert: () => void
}>

function ThemeSwatch({ theme }: Readonly<{ theme: DailyPrescriptionTheme }>) {
  if (theme === 'CLINIC_MINIMAL') {
    return (
      <div className="prescription-theme-swatch is-minimal" aria-hidden="true">
        <span className="prescription-theme-swatch-brand" />
        <span className="prescription-theme-swatch-rule" />
        <span className="prescription-theme-swatch-title" />
        <span className="prescription-theme-swatch-line" />
        <span className="prescription-theme-swatch-line is-short" />
      </div>
    )
  }
  return (
    <div className="prescription-theme-swatch is-classic" aria-hidden="true">
      <span className="prescription-theme-swatch-paper">
        <span className="prescription-theme-swatch-title" />
        <span className="prescription-theme-swatch-line" />
        <span className="prescription-theme-swatch-line is-short" />
      </span>
    </div>
  )
}

export function PrescriptionThemeSelector({
  accountTheme,
  previewTheme,
  sample,
  saving,
  error,
  onPreview,
  onSave,
  onRevert,
}: Props) {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return undefined
    const previousBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      // 关闭选择器即放弃临时预览，账户默认款式不受影响。
      onRevert()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('keydown', closeOnEscape)
      document.body.style.overflow = previousBodyOverflow
    }
  }, [onRevert, open])

  function close() {
    setOpen(false)
    onRevert()
  }

  const portal = open && typeof document !== 'undefined'
    ? createPortal(
      <div
        className="prescription-theme-backdrop"
        role="presentation"
        data-prescription-theme-dialog="true"
        onClick={(event) => { if (event.target === event.currentTarget) close() }}
      >
        <section className="prescription-theme-dialog" role="dialog" aria-modal="true" aria-labelledby="prescription-theme-title">
          <header className="prescription-theme-header">
            <div>
              <h2 id="prescription-theme-title">每日处方款式</h2>
              <p>款式只改变呈现方式，处方内容、编号、日期与奖励记录都不会改变。</p>
            </div>
            <button type="button" className="prescription-theme-close" onClick={close} aria-label="关闭款式选择">×</button>
          </header>

          <div className="prescription-theme-options" role="radiogroup" aria-label="选择处方款式">
            {DAILY_PRESCRIPTION_THEMES.map((theme) => {
              const meta = DAILY_PRESCRIPTION_THEME_META[theme]
              const active = previewTheme === theme
              return (
                <button
                  key={theme}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`prescription-theme-option${active ? ' is-active' : ''}`}
                  data-prescription-theme-option={theme}
                  onClick={() => onPreview(theme)}
                >
                  <span className="prescription-theme-preview">
                    {sample
                      ? <PrescriptionArtwork data={sample} theme={theme} scale={0.32} />
                      : <ThemeSwatch theme={theme} />}
                  </span>
                  <span className="prescription-theme-copy">
                    <strong>{meta.name}</strong>
                    <small>{meta.summary}</small>
                    <span className="prescription-theme-badges">
                      {accountTheme === theme ? <b data-prescription-theme-default={theme}>账户默认</b> : null}
                      {active ? <b className="is-preview">当前展示</b> : null}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>

          {error ? <p className="prescription-theme-error" role="alert">{error}</p> : null}

          <footer className="prescription-theme-footer">
            <button
              type="button"
              className="prescription-theme-action"
              data-prescription-theme-reset="true"
              onClick={() => onSave('CLASSIC')}
              disabled={saving}
            >
              恢复标准版
            </button>
            <div className="prescription-theme-footer-main">
              <button type="button" className="prescription-theme-action" onClick={close} disabled={saving}>取消</button>
              <button
                type="button"
                className="prescription-theme-action is-primary"
                data-prescription-theme-save="true"
                onClick={() => onSave(previewTheme)}
                disabled={saving}
              >
                {saving ? '正在保存…' : '设为默认款式'}
              </button>
            </div>
          </footer>
        </section>
      </div>,
      document.body,
    )
    : null

  return (
    <>
      <button
        type="button"
        className="daily-prescription-action"
        data-prescription-theme-button="true"
        onClick={() => setOpen(true)}
        aria-expanded={open}
        aria-label={`处方款式（当前：${DAILY_PRESCRIPTION_THEME_META[accountTheme].name}）`}
      >
        款式
      </button>
      {portal}
    </>
  )
}
