'use client'

import { createPortal } from 'react-dom'
import { useEffect, useId, useRef, useState } from 'react'
import { PrinterChassis } from '@/components/games/MusicPrescriptionPrinter'
import { renderPrescriptionImage, type PrescriptionArtworkData } from '@/lib/prescription-canvas'
import type { DailyPrescriptionTheme } from '@/lib/daily-prescription-theme'

export type PrescriptionImageData = PrescriptionArtworkData

type GeneratedPrescriptionImage = Readonly<{
  dataUrl: string
}>

export function SavePrescriptionButton({ data, theme = 'CLASSIC', label = '保存处方' }: {
  data: PrescriptionImageData
  theme?: DailyPrescriptionTheme
  label?: string
}) {
  const selectorId = useId()
  const stage = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const [selecting, setSelecting] = useState(false)
  const [style, setStyle] = useState<'classic' | 'printer'>('classic')
  const [images, setImages] = useState<Partial<Record<'classic' | 'printer', GeneratedPrescriptionImage>>>({})
  const [failed, setFailed] = useState<Partial<Record<'classic' | 'printer', boolean>>>({})
  const [attempt, setAttempt] = useState(0)
  const [savedStyle, setSavedStyle] = useState<'classic' | 'printer'>('classic')
  const [message, setMessage] = useState('')
  const [preview, setPreview] = useState<GeneratedPrescriptionImage | null>(null)

  useEffect(() => {
    if (!preview) return undefined

    const previousBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPreview(null)
    }
    document.addEventListener('keydown', closeOnEscape)

    return () => {
      document.removeEventListener('keydown', closeOnEscape)
      document.body.style.overflow = previousBodyOverflow
    }
  }, [preview])

  useEffect(() => {
    if (!selecting) return
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelecting(false)
        opener.current?.focus()
      }
    }
    document.addEventListener('keydown', escape)
    return () => {
      document.body.style.overflow = before
      document.removeEventListener('keydown', escape)
    }
  }, [selecting])

  useEffect(() => {
    if (!selecting) return
    let cancelled = false
    const chassis = stage.current?.querySelector('svg')
    if (!chassis) return
    const update = (variant: 'classic' | 'printer', task: Promise<GeneratedPrescriptionImage>) => {
      void task.then((image) => {
        if (!cancelled) setImages((current) => ({ ...current, [variant]: image }))
      }).catch(() => {
        if (!cancelled) setFailed((current) => ({ ...current, [variant]: true }))
      })
    }
    const original = renderPrescriptionImage(data, theme)
    update('classic', original)
    update('printer', Promise.all([original, import('@/lib/prescription-printer-export')])
      .then(([paper, { renderPrescriptionPrinterImage }]) => renderPrescriptionPrinterImage(paper, chassis)))
    return () => { cancelled = true }
  }, [selecting, data, theme, attempt])

  function openSelector() {
    setImages({})
    setFailed({})
    setMessage('')
    try {
      setStyle(localStorage.getItem('ecfc:prescription-export-style') === 'printer' ? 'printer' : 'classic')
    } catch { /* export remains available without persistent storage */ }
    setSelecting(true)
  }

  function closeSelector() {
    setSelecting(false)
    opener.current?.focus()
  }

  function downloadSelection() {
    const image = images[style]
    if (!image) return
    try { localStorage.setItem('ecfc:prescription-export-style', style) } catch { /* optional preference */ }
    const link = document.createElement('a')
    link.href = image.dataUrl
    link.download = `每日处方-${data.dateKey}-${style === 'printer' ? '复古打印机' : '经典处方'}.png`
    if ('download' in link) {
      document.body.append(link)
      link.click()
      link.remove()
    }
    setSelecting(false)
    setSavedStyle(style)
    setPreview(image)
    setMessage('图片已生成')
  }

  const styles = [
    { id: 'classic', label: '仅处方纸' },
    { id: 'printer', label: '带打印机' },
  ] as const
  const selectionPortal = selecting && typeof document !== 'undefined' ? createPortal(
    <div className="prescription-preview-backdrop prescription-style-backdrop" onClick={(event) => { if (event.target === event.currentTarget) closeSelector() }}>
      <section className="prescription-preview-dialog prescription-style-dialog" role="dialog" aria-modal="true" aria-labelledby={selectorId}>
        <header className="prescription-preview-header">
          <h2 id={selectorId}>保存处方</h2>
          <button type="button" className="prescription-preview-close" onClick={closeSelector} aria-label="关闭保存样式">×</button>
        </header>
        <div ref={stage} hidden aria-hidden="true"><PrinterChassis /></div>
        <div className="prescription-style-options" aria-label="保存样式">
          {styles.map((option) => <button type="button" key={option.id} aria-pressed={style === option.id} onClick={() => setStyle(option.id)}>
            <span className="prescription-style-thumbnail">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {images[option.id] ? <img src={images[option.id]!.dataUrl} alt="" /> : <span>{failed[option.id] ? '预览生成失败' : '生成预览中…'}</span>}
            </span>
            <span>{option.label}</span>
          </button>)}
        </div>
        <footer className="prescription-style-actions">
          {failed[style] ? <button type="button" className="daily-prescription-action" onClick={() => { setFailed({}); setAttempt((value) => value + 1) }}>重试预览</button> : null}
          <button type="button" className="prescription-save-button" onClick={downloadSelection} disabled={!images[style]}>保存图片</button>
        </footer>
      </section>
    </div>,
    document.body,
  ) : null

  const previewPortal = preview && typeof document !== 'undefined'
    ? createPortal(
      <div
        className="prescription-preview-backdrop"
        role="presentation"
        onClick={(event) => { if (event.target === event.currentTarget) setPreview(null) }}
      >
        <section className="prescription-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="prescription-preview-title">
          <header className="prescription-preview-header">
            <div>
              <h2 id="prescription-preview-title">处方图片已生成</h2>
            </div>
            <button type="button" className="prescription-preview-close" onClick={() => setPreview(null)} aria-label="关闭处方图片预览">×</button>
          </header>
          <p className="prescription-preview-hint prescription-preview-hint-desktop">右键点击图片，可复制或保存图片</p>
          <p className="prescription-preview-hint prescription-preview-hint-mobile">长按图片可保存或转发</p>
          <div className="prescription-preview-image-wrap">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview.dataUrl} alt={`每日处方图片（${savedStyle === 'printer' ? '复古打印机' : theme === 'CLINIC_MINIMAL' ? '简洁版' : '标准版'}）`} className="prescription-preview-image" />
          </div>
        </section>
      </div>,
      document.body,
    )
    : null

  return (
    <>
      <span className="prescription-save-action">
        <button
          type="button"
          className="prescription-save-button"
          data-prescription-save-button="true"
          ref={opener}
          onClick={openSelector}
          aria-haspopup="dialog"
        >
          {label}
        </button>
        {message ? <span className="prescription-save-message" role="status">{message}</span> : null}
      </span>
      {selectionPortal}
      {previewPortal}
    </>
  )
}
