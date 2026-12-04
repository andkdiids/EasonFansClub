import { createRoot } from 'react-dom/client'
import { DailyPrescriptionDetail } from '@/components/games/DailyPrescriptionDetail'
import type { PrescriptionArtworkData } from '@/lib/prescription-canvas'

type MockState = {
  theme: 'CLASSIC' | 'CLINIC_MINIMAL'
  themePatchCalls: string[]
  historyRequests: string[]
  drawPosts: number
  drawn: boolean
}

const today: PrescriptionArtworkData = {
  dateKey: '2026-12-03',
  points: 13,
  prescriptionCode: 'ECFC-F244A087',
  issuedAtBeijing: '2026-12-03 18:43',
  lyric: { text: '感情总是善良，残忍的是人会成长。', songTitle: '不如这样' },
  user: {
    uid: 1,
    nickname: 'Andkdiids',
    avatarUrl: null,
  },
}

function historyRecord(index: number) {
  const day = String(30 - index).padStart(2, '0')
  return {
    id: `draw-${index}`,
    userId: 'user-1',
    user: today.user,
    dateKey: `2026-11-${day}`,
    points: 10 + index,
    rewarded: true,
    rewardFromLedger: index % 2 === 0,
    prescriptionCode: `ECFC-H${String(index).padStart(4, '0')}`,
    issuedAtBeijing: `2026-11-${day} 09:${String(10 + index).padStart(2, '0')}`,
    lyric: { text: `历史处方歌词第 ${index} 条，用于验证处方架缩略图。`, songTitle: `历史歌曲 ${index}` },
  }
}

const history = Array.from({ length: 8 }, (_, index) => historyRecord(index))

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

export function mount(element: HTMLElement, initialTheme: 'CLASSIC' | 'CLINIC_MINIMAL' = 'CLASSIC', unclaimed = false, failOnce = false) {
  const state: MockState = { theme: initialTheme, themePatchCalls: [], historyRequests: [], drawPosts: 0, drawn: !unclaimed }
  ;(window as unknown as { __prescriptionMock: MockState }).__prescriptionMock = state
  const realFetch = window.fetch.bind(window)

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url, location.href)
    if (url.pathname === '/api/entertainment/daily-draw') {
      if (init?.method === 'POST') {
        state.drawPosts++
        await new Promise((resolve) => window.setTimeout(resolve, 190))
        if (failOnce && state.drawPosts === 1) return jsonResponse({ ok: false, error: '领取暂时失败' }, 500)
        const created = !state.drawn
        state.drawn = true
        return jsonResponse({ ok: true, data: { created, draw: { ...today, totalPoints: 120 } } })
      }
      return jsonResponse({
        ok: true,
        data: { hasDrawn: state.drawn, remainingCount: state.drawn ? 0 : 1, totalPoints: state.drawn ? 120 : 107, draw: state.drawn ? { ...today, totalPoints: 120 } : null },
      })
    }
    if (url.pathname === '/api/profile/prescription-theme') {
      if ((init?.method || 'GET').toUpperCase() === 'PATCH') {
        const body = JSON.parse(String(init?.body || '{}')) as { theme?: 'CLASSIC' | 'CLINIC_MINIMAL' }
        if (body.theme) {
          state.theme = body.theme
          state.themePatchCalls.push(body.theme)
        }
        return jsonResponse({ theme: state.theme })
      }
      return jsonResponse({ theme: state.theme })
    }
    if (url.pathname === '/api/entertainment/daily-draw/history') {
      const page = Number(url.searchParams.get('page') || '1')
      const limit = Number(url.searchParams.get('limit') || '6')
      state.historyRequests.push(`${page}:${limit}`)
      const items = unclaimed && state.drawn ? [{ ...history[0], ...today, id: 'today' }, ...history] : history
      const start = (page - 1) * limit
      return jsonResponse({
        ok: true,
        data: {
          records: items.slice(start, start + limit),
          query: '',
          dateKey: null,
          pagination: {
            page,
            pageSize: limit,
            total: items.length,
            totalPages: Math.ceil(items.length / limit),
            hasPrevious: page > 1,
            hasNext: start + limit < items.length,
          },
        },
      })
    }
    return realFetch(input as RequestInfo, init)
  }

  const root = createRoot(element)
  root.render(<DailyPrescriptionDetail />)
  return () => {
    root.unmount()
    window.fetch = realFetch
  }
}

export const fixture = today
export const historyFixture = history
