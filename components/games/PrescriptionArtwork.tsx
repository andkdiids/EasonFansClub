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

type Props = Readonly<{
  data: PrescriptionArtworkData
  className?: string
}>

export function PrescriptionArtwork({ data, className = '' }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    setReady(false)
    void (async () => {
      try {
        if (document.fonts?.ready) await document.fonts.ready
        const avatar = await loadPrescriptionAvatar(data.user.avatarUrl)
        if (cancelled || !canvasRef.current) return
        drawPrescriptionCanvas(canvasRef.current, data, { avatar })
        setReady(true)
      } catch (error) {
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
  ])

  return (
    <div
      className={`prescription-artwork ${className}`.trim()}
      style={{ aspectRatio: `${PRESCRIPTION_IMAGE_WIDTH} / ${PRESCRIPTION_IMAGE_HEIGHT}` }}
    >
      <canvas
        ref={canvasRef}
        width={PRESCRIPTION_IMAGE_WIDTH}
        height={PRESCRIPTION_IMAGE_HEIGHT}
        role="img"
        aria-label={`每日处方：${data.lyric?.songTitle || '今日处方'}`}
        className={`prescription-artwork-canvas${ready ? ' is-ready' : ''}`}
        data-prescription-code={data.prescriptionCode}
        style={{ aspectRatio: String(PRESCRIPTION_IMAGE_ASPECT) }}
      />
      {!ready ? <span className="prescription-artwork-loading" aria-hidden="true">正在生成处方…</span> : null}
    </div>
  )
}
