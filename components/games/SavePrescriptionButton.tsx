'use client'

import { createPortal } from 'react-dom'
import { useEffect, useState } from 'react'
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
  const [saving, setSaving] = useState(false)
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

  async function handleSave() {
    if (saving) return
    setSaving(true)
    setMessage('正在生成图片…')
    try {
      await new Promise<void>((resolve) => {
        if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(() => resolve())
        else window.setTimeout(resolve, 0)
      })
      const image = await renderPrescriptionImage(data, theme)
      setPreview(image)
      setMessage('图片已生成')
    } catch (error) {
      console.error('[daily-prescription-save]', error)
      setMessage('生成失败，请重试')
    } finally {
      setSaving(false)
    }
  }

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
            <img src={preview.dataUrl} alt={`每日处方图片（${theme === 'CLINIC_MINIMAL' ? '简洁版' : '标准版'}）`} className="prescription-preview-image" />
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
          onClick={() => void handleSave()}
          disabled={saving}
          aria-busy={saving}
        >
          {saving ? '正在生成图片…' : label}
        </button>
        {message ? <span className="prescription-save-message" role="status">{message}</span> : null}
      </span>
      {previewPortal}
    </>
  )
}
