import { PRESCRIPTION_DESIGN_CANVAS, prescriptionIdentityLayout } from '@/lib/prescription-design'
import {
  resolvePrescriptionVisual,
  seededRandom,
  type PrescriptionVisualSpec,
} from '@/lib/prescription-visual'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { DEFAULT_DAILY_PRESCRIPTION_THEME, type DailyPrescriptionTheme } from '@/lib/daily-prescription-theme'

export const PRESCRIPTION_IMAGE_WIDTH = PRESCRIPTION_DESIGN_CANVAS.width
export const PRESCRIPTION_IMAGE_HEIGHT = PRESCRIPTION_DESIGN_CANVAS.height
export const PRESCRIPTION_IMAGE_ASPECT = PRESCRIPTION_DESIGN_CANVAS.aspectRatio

const FONT_FAMILY = '"Noto Sans SC", "Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", "Source Han Sans SC", sans-serif'
const LINE_HEIGHT_MULTIPLIER = 1.38

export type PrescriptionArtworkData = Readonly<{
  dateKey: string
  points: number
  prescriptionCode: string
  issuedAtBeijing?: string
  lyric: Readonly<{ text: string; songTitle: string }> | null
  user: Readonly<{ uid: number; nickname: string; avatarUrl?: string | null }>
}>

export function prescriptionArtworkSpec(data: PrescriptionArtworkData) {
  return resolvePrescriptionVisual({
    dateKey: data.dateKey,
    songTitle: data.lyric?.songTitle,
    lyricText: data.lyric?.text,
  })
}

function fontWeight(weight: number) {
  return `${weight}`
}

export function font(size: number, weight: number) {
  return `${fontWeight(weight)} ${size}px ${FONT_FAMILY}`
}

/** Keep latin words intact while allowing CJK per-character wrapping. */
function textTokens(text: string) {
  const tokens: string[] = []
  let latin = ''
  for (const character of Array.from(text)) {
    const isLatin = /[A-Za-z0-9'’\-_.]/.test(character)
    if (isLatin) {
      latin += character
      continue
    }
    if (latin) { tokens.push(latin); latin = '' }
    tokens.push(character)
  }
  if (latin) tokens.push(latin)
  return tokens
}

export function wrapText(context: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const lines: string[] = []
  let line = ''
  for (const token of textTokens(text.replace(/\s+/g, ' '))) {
    const next = line + token
    if (line && context.measureText(next).width > maxWidth) {
      lines.push(line.trimEnd())
      line = token.trimStart()
    } else {
      line = next
    }
  }
  if (line) lines.push(line.trimEnd())
  return lines.length ? lines : ['']
}

export function fitParagraph(
  context: CanvasRenderingContext2D,
  text: string,
  sizes: readonly number[],
  maxWidth: number,
  maxHeight: number,
  maxLines: number,
  weight: number,
) {
  for (const size of sizes) {
    context.font = font(size, weight)
    const lines = wrapText(context, text, maxWidth)
    if (lines.length <= maxLines && lines.length * size * LINE_HEIGHT_MULTIPLIER <= maxHeight) {
      return { size, lines, lineHeight: size * LINE_HEIGHT_MULTIPLIER }
    }
  }
  const size = sizes[sizes.length - 1] || 24
  context.font = font(size, weight)
  const lines = wrapText(context, text, maxWidth).slice(0, maxLines)
  if (lines.length) {
    let last = lines[lines.length - 1]
    while (last && context.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1)
    lines[lines.length - 1] = `${last}…`
  }
  return { size, lines, lineHeight: size * LINE_HEIGHT_MULTIPLIER }
}

export function fitSingleLine(context: CanvasRenderingContext2D, text: string, sizes: readonly number[], maxWidth: number, weight: number) {
  for (const size of sizes) {
    context.font = font(size, weight)
    const width = context.measureText(text).width
    if (width <= maxWidth) return { size, width, scale: 1 }
  }
  const size = sizes[sizes.length - 1] || 14
  context.font = font(size, weight)
  const width = Math.max(1, context.measureText(text).width)
  return { size, width, scale: Math.min(1, maxWidth / width) }
}

export function drawLines(
  context: CanvasRenderingContext2D,
  lines: readonly string[],
  size: number,
  lineHeight: number,
  x: number,
  top: number,
  width: number,
  align: CanvasTextAlign,
  color: string,
  weight: number,
) {
  context.save()
  context.font = font(size, weight)
  context.fillStyle = color
  context.textAlign = align
  context.textBaseline = 'middle'
  const anchorX = align === 'center' ? x + width / 2 : align === 'right' ? x + width : x
  lines.forEach((line, index) => {
    context.fillText(line, anchorX, top + lineHeight * (index + 0.5))
  })
  context.restore()
}

export function drawParagraphBox(
  context: CanvasRenderingContext2D,
  text: string,
  sizes: readonly number[],
  box: Readonly<{ x: number; y: number; width: number; height: number }>,
  maxLines: number,
  align: CanvasTextAlign,
  color: string,
  weight: number,
) {
  const fitted = fitParagraph(context, text, sizes, box.width, box.height, maxLines, weight)
  const height = fitted.lines.length * fitted.lineHeight
  drawLines(context, fitted.lines, fitted.size, fitted.lineHeight, box.x, box.y + (box.height - height) / 2, box.width, align, color, weight)
}

export function drawRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, color: string, alpha = 1) {
  context.save()
  context.globalAlpha = alpha
  context.fillStyle = color
  context.fillRect(x, y, width, height)
  context.restore()
}

export function drawCircle(context: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string, alpha = 1, strokeWidth = 0) {
  context.save()
  context.globalAlpha = alpha
  context.beginPath()
  context.arc(x, y, radius, 0, Math.PI * 2)
  if (strokeWidth > 0) {
    context.strokeStyle = color
    context.lineWidth = strokeWidth
    context.stroke()
  } else {
    context.fillStyle = color
    context.fill()
  }
  context.restore()
}

function drawVinyl(context: CanvasRenderingContext2D, spec: PrescriptionVisualSpec) {
  const { width, height, vinyl } = PRESCRIPTION_DESIGN_CANVAS
  for (const record of spec.vinyls) {
    const centerX = record.x * width
    const centerY = record.y * height
    const radius = vinyl.radius * record.radiusScale
    drawCircle(context, centerX, centerY, radius, '#202226')
    context.save()
    context.translate(centerX, centerY)
    context.rotate((record.rotation * Math.PI) / 180)
    for (let index = 0; index < record.grooveCount; index += 1) {
      drawCircle(context, 0, 0, radius * (0.9 - index * 0.09), '#AEB2B4', 0.23, 3)
    }
    drawCircle(context, 0, 0, radius * record.labelRadiusRatio, record.labelColor)
    drawCircle(context, 0, 0, radius * record.labelRadiusRatio * 0.8, '#FFF3CD', 0.3, 2)
    drawRect(context, -radius * 0.13, -radius * 0.15, radius * 0.26, 4, '#FFF3CD', 0.64)
    drawCircle(context, 0, 0, radius * 0.035, '#141719')
    context.restore()
  }
}

function drawAccentBlocks(context: CanvasRenderingContext2D, spec: PrescriptionVisualSpec) {
  for (const block of [...spec.stripes, ...spec.accentBlocks]) {
    const x = block.x * PRESCRIPTION_DESIGN_CANVAS.width
    const y = block.y * PRESCRIPTION_DESIGN_CANVAS.height
    const width = block.width * PRESCRIPTION_DESIGN_CANVAS.width
    const height = block.height * PRESCRIPTION_DESIGN_CANVAS.height
    context.save()
    context.translate(x + width / 2, y + height / 2)
    context.rotate((block.rotation * Math.PI) / 180)
    context.globalAlpha = 0.94
    context.fillStyle = spec.palette[block.color]
    context.fillRect(-width / 2, -height / 2, width, height)
    context.restore()
  }
}

function drawStar(context: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string, seed: number) {
  const random = seededRandom(seed)
  context.save()
  context.beginPath()
  for (let point = 0; point < 10; point += 1) {
    const angle = -Math.PI / 2 + point * Math.PI / 5
    const jitter = 0.94 + random() * 0.12
    const length = radius * (point % 2 ? 0.46 : 0.94) * jitter
    const px = x + Math.cos(angle) * length
    const py = y + Math.sin(angle) * length
    if (point === 0) context.moveTo(px, py)
    else context.lineTo(px, py)
  }
  context.closePath()
  context.fillStyle = color
  context.fill()
  context.globalAlpha = 0.22
  context.strokeStyle = '#25272B'
  context.lineWidth = Math.max(2, radius * 0.045)
  context.stroke()
  context.restore()
}

export function drawAvatar(context: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, radius: number) {
  const sourceSize = Math.min(image.naturalWidth, image.naturalHeight)
  if (!sourceSize) return
  context.save()
  context.beginPath()
  context.arc(x, y, radius, 0, Math.PI * 2)
  context.clip()
  context.drawImage(
    image,
    (image.naturalWidth - sourceSize) / 2,
    (image.naturalHeight - sourceSize) / 2,
    sourceSize,
    sourceSize,
    x - radius,
    y - radius,
    radius * 2,
    radius * 2,
  )
  context.restore()
  drawCircle(context, x, y, radius, '#F4EBD4', 1, 3)
}

export function prescriptionArtworkTexts(data: PrescriptionArtworkData) {
  return {
    brand: '私家E院 ECFC',
    date: data.dateKey.replaceAll('-', '.'),
    title: data.lyric?.songTitle?.trim() || '',
    quote: data.lyric?.text?.trim() ? `「${data.lyric.text.trim()}」` : '',
    reward: `挂号费 +${data.points}`,
    uid: Number.isSafeInteger(data.user.uid) && data.user.uid > 0 ? `UID ${String(data.user.uid).padStart(5, '0')}` : 'UID —',
    nickname: data.user.nickname.trim(),
    code: `处方编号 ${data.prescriptionCode}`,
  }
}

export function drawPrescriptionCanvas(
  canvas: HTMLCanvasElement,
  data: PrescriptionArtworkData,
  options: { avatar?: HTMLImageElement | null; scale?: number } = {},
) {
  // 缩略图按比例降采样渲染，保持与 1080×1536 导出图完全一致的版式。
  const scale = Math.min(1, Math.max(0.15, options.scale ?? 1))
  canvas.width = Math.round(PRESCRIPTION_IMAGE_WIDTH * scale)
  canvas.height = Math.round(PRESCRIPTION_IMAGE_HEIGHT * scale)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('CANVAS_CONTEXT_UNAVAILABLE')
  context.setTransform(scale, 0, 0, scale, 0, 0)

  const spec = prescriptionArtworkSpec(data)
  const texts = prescriptionArtworkTexts(data)
  const { width, height, paper, title, quote, reward, rewardRule, date, identity } = PRESCRIPTION_DESIGN_CANVAS
  const { ink, accent, paper: paperColor } = spec.palette

  context.clearRect(0, 0, width, height)
  context.fillStyle = spec.palette.background
  context.fillRect(0, 0, width, height)
  drawAccentBlocks(context, spec)
  drawVinyl(context, spec)

  context.save()
  context.translate(spec.paperX, spec.paperY)
  context.scale(spec.paperScale, spec.paperScale)
  context.translate(paper.width / 2, paper.height / 2)
  context.rotate((spec.paperRotation * Math.PI) / 180)
  context.translate(-paper.width / 2, -paper.height / 2)
  drawRect(context, 0, 0, paper.width, paper.height, paperColor)
  context.save()
  context.globalAlpha = 0.12
  context.strokeStyle = ink
  context.lineWidth = 2
  context.strokeRect(0, 0, paper.width, paper.height)
  context.restore()

  drawLines(context, [texts.brand], 27, 27 * LINE_HEIGHT_MULTIPLIER, 82, 110, 430, 'left', ink, 800)

  const textMaxWidth = identity.width - identity.avatarRadius * 2 - identity.avatarGap
  const nicknameFit = texts.nickname ? fitSingleLine(context, texts.nickname, identity.nicknameFontSizes, textMaxWidth, 700) : null
  const uidFit = fitSingleLine(context, texts.uid, identity.uidFontSizes, textMaxWidth, 500)
  const identityLayout = prescriptionIdentityLayout(
    nicknameFit ? nicknameFit.width * nicknameFit.scale : 0,
    uidFit.width * uidFit.scale,
  )
  if (options.avatar) drawAvatar(context, options.avatar, identityLayout.avatarX, identityLayout.avatarY, identity.avatarRadius)

  if (nicknameFit && texts.nickname) {
    context.save()
    context.translate(identityLayout.nicknameX, identity.nicknameY)
    context.scale(nicknameFit.scale, 1)
    drawLines(context, [texts.nickname], nicknameFit.size, nicknameFit.size * LINE_HEIGHT_MULTIPLIER, 0, 0, identity.width, 'left', ink, 700)
    context.restore()
  }
  context.save()
  context.translate(identityLayout.uidX, identity.uidY)
  context.scale(uidFit.scale, 1)
  drawLines(context, [texts.uid], uidFit.size, uidFit.size * LINE_HEIGHT_MULTIPLIER, 0, 0, identity.width, 'left', ink, 500)
  context.restore()

  const titleFit = fitSingleLine(context, texts.title || '今日处方', title.fontSizes, title.width, 500)
  const titleScale = titleFit.scale
  const titleX = spec.titleAlignment === 'left' ? spec.titlePosition.x : spec.titlePosition.x + (spec.titlePosition.width - titleFit.width * titleScale) / 2
  context.save()
  context.translate(titleX, spec.titlePosition.y + Math.max(0, (spec.titlePosition.height - titleFit.size * LINE_HEIGHT_MULTIPLIER) / 2))
  context.scale(titleScale, 1)
  drawLines(context, [texts.title || '今日处方'], titleFit.size, titleFit.size * LINE_HEIGHT_MULTIPLIER, 0, 0, spec.titlePosition.width, 'left', ink, 500)
  context.restore()

  if (texts.quote) {
    drawParagraphBox(context, texts.quote, quote.fontSizes, spec.quotePosition, quote.maxLines, 'center', ink, 500)
  }
  context.save()
  context.translate(spec.decorativeLine.x, spec.decorativeLine.y)
  context.rotate((spec.decorativeLine.rotation * Math.PI) / 180)
  drawRect(context, 0, 0, spec.decorativeLine.width, rewardRule.height, accent, 0.9)
  context.restore()
  drawParagraphBox(context, texts.reward, reward.fontSizes, spec.rewardPosition, reward.maxLines, 'center', ink, 800)
  drawLines(context, [texts.date], date.fontSize, date.fontSize * LINE_HEIGHT_MULTIPLIER, spec.datePosition.x, spec.datePosition.y, spec.datePosition.width, 'right', ink, 500)

  // Web 处方编号：放在纸张内部底部，参与图片渲染，随保存/分享一起导出。
  let codeSize = 20
  context.font = font(codeSize, 500)
  while (codeSize > 14 && context.measureText(texts.code).width > 480) {
    codeSize -= 1
    context.font = font(codeSize, 500)
  }
  context.save()
  context.globalAlpha = 0.55
  context.fillStyle = ink
  context.textAlign = 'left'
  context.textBaseline = 'middle'
  context.font = font(codeSize, 500)
  context.fillText(texts.code, 82, 1210)
  context.restore()

  spec.starPositions.forEach((position, index) => {
    context.save()
    context.translate(position.x, position.y)
    context.rotate((position.rotation * Math.PI) / 180)
    drawStar(context, 0, 0, 31 * position.scale, index === 0 ? accent : spec.palette.secondary, spec.seed + index * 43)
    context.restore()
  })

  context.restore()
  return { spec, texts }
}

export async function loadPrescriptionAvatar(url?: string | null) {
  if (!url) return null
  const imageUrl = publicImageVariantUrl(url, 'avatar-md')
  if (!imageUrl) return null
  return new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image()
    let settled = false
    const finish = (result: HTMLImageElement | null) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      resolve(result)
    }
    const timer = window.setTimeout(() => finish(null), 5000)
    image.crossOrigin = 'anonymous'
    image.decoding = 'async'
    image.onload = () => finish(image)
    image.onerror = () => finish(null)
    image.src = imageUrl
  })
}

function dataUrlToBlob(dataUrl: string) {
  const separatorIndex = dataUrl.indexOf(',')
  if (separatorIndex < 0) throw new Error('PRESCRIPTION_DATA_URL_INVALID')
  const header = dataUrl.slice(0, separatorIndex)
  const payload = dataUrl.slice(separatorIndex + 1)
  const mimeType = header.match(/^data:([^;]+);base64$/)?.[1] || 'image/png'
  const binary = atob(payload)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return new Blob([bytes], { type: mimeType })
}

export async function renderPrescriptionImage(data: PrescriptionArtworkData, theme: DailyPrescriptionTheme = DEFAULT_DAILY_PRESCRIPTION_THEME) {
  if (document.fonts?.ready) await document.fonts.ready
  const avatar = await loadPrescriptionAvatar(data.user.avatarUrl)
  const canvas = document.createElement('canvas')
  // 简洁版单独成模块，避免把另一套版式压进标准版渲染路径。
  const result = theme === 'CLINIC_MINIMAL'
    ? await (await import('@/lib/prescription-canvas-minimal')).drawClinicMinimalPrescriptionCanvas(canvas, data, { avatar })
    : drawPrescriptionCanvas(canvas, data, { avatar })
  const dataUrl = canvas.toDataURL('image/png')
  const blob = dataUrlToBlob(dataUrl)
  return { ...result, theme, blob, dataUrl, avatarRendered: Boolean(avatar), width: canvas.width, height: canvas.height }
}

export { PRESCRIPTION_DESIGN_CANVAS }
