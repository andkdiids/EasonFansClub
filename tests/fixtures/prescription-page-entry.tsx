import { createRoot } from 'react-dom/client'
import { PrescriptionArtwork } from '@/components/games/PrescriptionArtwork'
import { SavePrescriptionButton } from '@/components/games/SavePrescriptionButton'
import type { PrescriptionArtworkData } from '@/lib/prescription-canvas'

export function mount(element: HTMLElement, data: PrescriptionArtworkData) {
  const root = createRoot(element)
  root.render(
    <div className="daily-prescription-page-inner">
      <a className="daily-prescription-back" href="#checkin">← 返回每日挂号</a>
      <section className="daily-prescription-panel">
        <header className="daily-prescription-page-header">
          <h2>今日处方</h2>
          <div className="daily-prescription-actions">
            <SavePrescriptionButton data={data} />
            <a className="daily-prescription-action" href="/prescription/history">查看历史处方</a>
          </div>
        </header>
        <PrescriptionArtwork data={data} className="prescription-issued-artwork" />
      </section>
    </div>,
  )
  return () => root.unmount()
}

export const fixture: PrescriptionArtworkData = {
  dateKey: '2026-12-02',
  points: 13,
  prescriptionCode: 'ECFC-F244A087',
  issuedAtBeijing: '2026-12-02 18:43',
  lyric: { text: '感情总是善良，残忍的是人会成长。', songTitle: '不如这样' },
  user: {
    uid: 1,
    nickname: 'Andkdiids',
    avatarUrl: 'https://media.ecfc.fans/media/avatars/cmrdg98zx0000tqzczojza8iy/c5174d67-68fd-43b4-a917-c2d4b870f412/source.webp',
  },
}
