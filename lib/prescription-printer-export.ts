import { drawAvatar, drawLines, font, loadPrescriptionAvatar, prescriptionArtworkTexts, type PrescriptionArtworkData } from '@/lib/prescription-canvas'

export const PRINTER_EXPORT_WIDTH = 1440
const SIDE = 72
const TOP = 54
const BOTTOM = 82
const MACHINE_WIDTH = PRINTER_EXPORT_WIDTH - SIDE * 2
const MACHINE_HEIGHT = MACHINE_WIDTH * 258 / 480
// Same coordinates as the completed in-page printer: the sheet occupies 59.5%
// of the stage and begins inside its outlet (not below the legs).
export const PRINTER_PAPER_WIDTH = MACHINE_WIDTH * 0.595
export const PRINTER_PAPER_TOP = TOP + MACHINE_HEIGHT - MACHINE_WIDTH * 0.119

function getCharacters(text: string) {
  if (typeof Intl.Segmenter === 'function') return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (part) => part.segment)
  return Array.from(text)
}

export function wrapPrinterText(text: string, width: number, measure: (line: string) => number) {
  return text.split(/\r\n?|\n/).flatMap((paragraph) => {
    const lines: string[] = []
    let line = ''
    for (const char of getCharacters(paragraph)) {
      const next = line + char
      if (line && measure(next) > width) {
        lines.push(line)
        line = char
      } else line = next
    }
    lines.push(line)
    return lines
  })
}

async function rasterizeChassis(svg: SVGSVGElement) {
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute('width', String(MACHINE_WIDTH))
  clone.setAttribute('height', String(Math.round(MACHINE_HEIGHT)))
  clone.setAttribute('font-family', 'Noto Sans SC, PingFang SC, Microsoft YaHei, sans-serif')
  clone.querySelector('.rx-printer-glow')?.setAttribute('opacity', '0.62')
  clone.querySelector('.rx-printer-light')?.setAttribute('opacity', '0.57')
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image()
      image.onload = () => resolve(image)
      image.onerror = () => reject(new Error('PRESCRIPTION_PRINTER_SVG_LOAD_FAILED'))
      image.src = url
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function renderPrescriptionPrinterImage(data: PrescriptionArtworkData, chassis: SVGSVGElement) {
  if (document.fonts?.ready) await document.fonts.ready
  const avatarUrl = data.user.avatarUrl
  const [machine, avatar] = await Promise.all([rasterizeChassis(chassis), loadPrescriptionAvatar(avatarUrl)])
  if (avatarUrl && !avatar) throw new Error('PRESCRIPTION_PRINTER_AVATAR_LOAD_FAILED')
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) throw new Error('PRESCRIPTION_PRINTER_CANVAS_UNAVAILABLE')
  const left = (PRINTER_EXPORT_WIDTH - PRINTER_PAPER_WIDTH) / 2
  const inset = 48
  const inner = PRINTER_PAPER_WIDTH - inset * 2
  const texts = prescriptionArtworkTexts(data)
  function lines(text: string, width: number, size: number, weight: number) {
    context!.font = font(size, weight)
    return wrapPrinterText(text, width, (value) => context!.measureText(value).width)
  }
  const avatarIndent = avatar ? 98 : 0
  const name = lines(texts.nickname, inner - avatarIndent - 6, 34, 700)
  const title = lines(texts.title || '今日处方', inner, 47, 800)
  const lyrics = data.lyric?.text ? lines(data.lyric.text, inner, 32, 500) : []
  const metadata = [
    ...(data.issuedAtBeijing ? [`开具时间 ${data.issuedAtBeijing}`] : []),
    texts.code,
  ].flatMap((value) => lines(value, inner, 25, 500))
  const identityY = PRINTER_PAPER_TOP + 142
  const titleY = identityY + Math.max(99, name.length * 43 + 39) + 32
  const lyricsY = titleY + title.length * 63 + 18
  const rewardY = lyricsY + lyrics.length * 49 + 32
  const metaY = rewardY + 88
  const bottom = metaY + metadata.length * 35 + 54
  canvas.width = PRINTER_EXPORT_WIDTH
  canvas.height = Math.max(PRINTER_EXPORT_WIDTH + 12, Math.ceil(bottom + BOTTOM))
  if (canvas.height > 8192) throw new Error('PRESCRIPTION_PRINTER_IMAGE_TOO_TALL')

  const background = context.createLinearGradient(0, 0, PRINTER_EXPORT_WIDTH, canvas.height)
  background.addColorStop(0, '#30363d')
  background.addColorStop(1, '#1a2027')
  context.fillStyle = background
  context.fillRect(0, 0, canvas.width, canvas.height)
  const glow = context.createRadialGradient(canvas.width / 2, 305, 0, canvas.width / 2, 305, 590)
  glow.addColorStop(0, '#a47a49aa')
  glow.addColorStop(1, '#a47a4900')
  context.fillStyle = glow
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(machine, SIDE, TOP, MACHINE_WIDTH, MACHINE_HEIGHT)

  context.save()
  const paper = context.createLinearGradient(left, PRINTER_PAPER_TOP, left + PRINTER_PAPER_WIDTH, bottom)
  paper.addColorStop(0, '#f8f1e1')
  paper.addColorStop(1, '#efe2c8')
  context.fillStyle = paper
  context.shadowColor = '#0b121cb3'
  context.shadowBlur = 22
  context.shadowOffsetY = 12
  context.fillRect(left, PRINTER_PAPER_TOP, PRINTER_PAPER_WIDTH, bottom - PRINTER_PAPER_TOP)
  context.restore()
  const feedShadow = context.createLinearGradient(0, PRINTER_PAPER_TOP, 0, PRINTER_PAPER_TOP + 28)
  feedShadow.addColorStop(0, '#18253650')
  feedShadow.addColorStop(1, '#18253600')
  context.fillStyle = feedShadow
  context.fillRect(left, PRINTER_PAPER_TOP, PRINTER_PAPER_WIDTH, 28)

  const x = left + inset
  const ink = '#22364d'
  drawLines(context, [texts.brand], 23, 32, x, PRINTER_PAPER_TOP + 39, inner, 'left', ink, 700)
  drawLines(context, ['每日处方'], 49, 59, x, PRINTER_PAPER_TOP + 73, inner, 'left', ink, 800)
  drawLines(context, [texts.date], 24, 32, x, PRINTER_PAPER_TOP + 83, inner, 'right', '#695344', 600)
  if (avatar) drawAvatar(context, avatar, x + 39, identityY + 42, 36)
  drawLines(context, name, 34, 43, x + avatarIndent, identityY, inner - avatarIndent, 'left', ink, 700)
  drawLines(context, [texts.uid], 22, 31, x + avatarIndent, identityY + name.length * 43, inner - avatarIndent, 'left', '#695344', 500)
  context.fillStyle = '#b29a76'
  context.fillRect(x, titleY - 18, inner, 2)
  drawLines(context, title, 47, 63, x, titleY, inner, 'left', ink, 800)
  drawLines(context, lyrics, 32, 49, x, lyricsY, inner, 'left', ink, 500)
  drawLines(context, [texts.reward], 42, 60, x, rewardY, inner, 'left', ink, 800)
  context.fillRect(x, metaY - 14, inner, 2)
  drawLines(context, metadata, 25, 35, x, metaY, inner, 'left', '#695344', 500)

  return { dataUrl: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height }
}
