'use client'

import { useEffect, useRef, useState } from 'react'
import {
  PRESCRIPTION_IMAGE_ASPECT,
  PRESCRIPTION_IMAGE_HEIGHT,
  PRESCRIPTION_IMAGE_WIDTH,
  drawPrescriptionCanvas,
  loadPrescriptionAvatar,
  type PrescriptionArtworkData,
} from '@/lib/prescription-canvas'
import { drawClinicMinimalPrescriptionCanvas } from '@/lib/prescription-canvas-minimal'
import type { DailyPrescriptionTheme } from '@/lib/daily-prescription-theme'

type Props = Readonly<{
  data: PrescriptionArtworkData
  className?: string
  theme?: DailyPrescriptionTheme
  /** 缩略图按比例降采样渲染，版式与 1080×1536 导出图一致。 */
  scale?: number
  onStatus?: (status: 'ready' | 'failed') => void
}>

export function PrescriptionArtwork({ data, className = '', theme = 'CLASSIC', scale = 1, onStatus }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let cancelled = false
    setReady(false)
    setFailed(false)
    void (async () => {
      try {
        if (document.fonts?.ready) await document.fonts.ready
        const avatar = await loadPrescriptionAvatar(data.user.avatarUrl)
        if (cancelled || !canvasRef.current) return
        if (theme === 'CLINIC_MINIMAL') drawClinicMinimalPrescriptionCanvas(canvasRef.current, data, { avatar, scale })
        else drawPrescriptionCanvas(canvasRef.current, data, { avatar, scale })
        setReady(true)
        onStatus?.('ready')
      } catch (error) {
        if (cancelled) return
        setFailed(true)
        onStatus?.('failed')
        console.error('[prescription-artwork]', error)
      }
    })()
    return () => { cancelled = true }
  }, [
    data,
    data.dateKey,
    data.points,
    data.prescriptionCode,
    data.lyric?.text,
    data.lyric?.songTitle,
    data.user.uid,
    data.user.nickname,
    data.user.avatarUrl,
    theme,
    scale,
    retry,
    onStatus,
  ])

  return (
    <div
      className={`prescription-artwork ${className}`.trim()}
      data-prescription-theme={theme}
      style={{ aspectRatio: `${PRESCRIPTION_IMAGE_WIDTH} / ${PRESCRIPTION_IMAGE_HEIGHT}` }}
    >
      <canvas
        ref={canvasRef}
        width={Math.round(PRESCRIPTION_IMAGE_WIDTH * scale)}
        height={Math.round(PRESCRIPTION_IMAGE_HEIGHT * scale)}
        role="img"
        aria-label={`每日处方（${theme === 'CLINIC_MINIMAL' ? '简洁版' : '标准版'}）：${data.lyric?.songTitle || '今日处方'}`}
        className={`prescription-artwork-canvas${ready ? ' is-ready' : ''}`}
        data-prescription-code={data.prescriptionCode}
        data-prescription-theme={theme}
        style={{ aspectRatio: String(PRESCRIPTION_IMAGE_ASPECT) }}
      />
      {!ready ? <span className="prescription-artwork-loading" aria-hidden="true">{failed ? '处方纸暂未生成' : '正在生成处方…'}</span> : null}
      {failed && onStatus ? <button type="button" className="rx-printer-retry daily-prescription-action" onClick={() => setRetry((previous) => previous + 1)}>重试生成处方纸</button> : null}
    </div>
  )
}
