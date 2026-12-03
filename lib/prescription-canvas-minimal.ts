import {
  PRESCRIPTION_IMAGE_HEIGHT,
  PRESCRIPTION_IMAGE_WIDTH,
  drawAvatar,
  prescriptionArtworkTexts,
  wrapText,
  type PrescriptionArtworkData,
} from '@/lib/prescription-canvas'

/**
 * 简洁版每日处方：纯白纸张 + 黑色油墨印刷。
 * 纸张纤维与油墨颗粒全部在 canvas 内程序化生成，因此预览、缩略图、
 * 高清导出与分享图片完全一致，不依赖任何第三方纹理图片。
 */
export const CLINIC_MINIMAL_THEME_TOKENS = Object.freeze({
  paper: '#FCFCFC',
  ink: '#121212',
  softInk: '#3A3A3A',
  rule: '#1A1A1A',
  grain: '#8A8A8A',
})

const SERIF_FAMILY = '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "SimSun", serif'
const PRINT_LATIN_FAMILY = '"Times New Roman", "Noto Serif", "Songti SC", "SimSun", serif'

const LAYOUT = Object.freeze({
  marginLeft: 84,
  marginRight: 84,
  contentWidth: 912,
})

const TEXTURE_WIDTH = 540
const TEXTURE_HEIGHT = 768

let paperTexture: HTMLCanvasElement | null = null

function serifFont(size: number, weight: number, family = SERIF_FAMILY) {
  return `${weight} ${size}px ${family}`
}

/**
 * 低对比度纸纤维：细颗粒 + 少量长短不一的纤维走向，
 * 全部随机生成并做轻微模糊平滑，避免出现规则网格、鱼鳞纹或摩尔纹。
 */
function buildPaperTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = TEXTURE_WIDTH
  canvas.height = TEXTURE_HEIGHT
  const context = canvas.getContext('2d')
  if (!context) return canvas

  const image = context.createImageData(TEXTURE_WIDTH, TEXTURE_HEIGHT)
  const data = image.data
  for (let index = 0; index < data.length; index += 4) {
    // 三次均匀分布相加近似正态，幅度 ±7/255，肉眼几乎不可见但能消除数字平滑感。
    const noise = (Math.random() + Math.random() + Math.random() - 1.5) * 4.6
    const value = Math.max(238, Math.min(255, 252 + noise))
    data[index] = value
    data[index + 1] = value
    data[index + 2] = value
    data[index + 3] = 255
  }
  context.putImageData(image, 0, 0)

  // 纸纤维：随机方向短划线，透明度极低，密度不均匀。
  context.lineCap = 'round'
  for (let index = 0; index < 520; index += 1) {
    const x = Math.random() * TEXTURE_WIDTH
    const y = Math.random() * TEXTURE_HEIGHT
    const length = 6 + Math.random() * 42
    const angle = (Math.random() - 0.5) * 0.5
    context.strokeStyle = `rgba(120,120,120,${0.02 + Math.random() * 0.035})`
    context.lineWidth = 0.6 + Math.random() * 0.7
    context.beginPath()
    context.moveTo(x, y)
    context.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length)
    context.stroke()
  }

  // 少量更深的纤维结节，模拟纸张表面的细微起伏。
  for (let index = 0; index < 160; index += 1) {
    context.fillStyle = `rgba(90,90,90,${0.02 + Math.random() * 0.03})`
    context.beginPath()
    context.arc(Math.random() * TEXTURE_WIDTH, Math.random() * TEXTURE_HEIGHT, 0.5 + Math.random() * 1.4, 0, Math.PI * 2)
    context.fill()
  }

  return canvas
}

function getPaperTexture() {
  if (!paperTexture) paperTexture = buildPaperTexture()
  return paperTexture
}

function paintPaper(context: CanvasRenderingContext2D) {
  context.fillStyle = CLINIC_MINIMAL_THEME_TOKENS.paper
  context.fillRect(0, 0, PRESCRIPTION_IMAGE_WIDTH, PRESCRIPTION_IMAGE_HEIGHT)
  context.save()
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(getPaperTexture(), 0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT, 0, 0, PRESCRIPTION_IMAGE_WIDTH, PRESCRIPTION_IMAGE_HEIGHT)
  context.restore()
}

function drawLines(
  context: CanvasRenderingContext2D,
  lines: readonly string[],
  size: number,
  lineHeight: number,
  x: number,
  top: number,
  width: number,
  align: CanvasTextAlign,
  weight: number,
  family = SERIF_FAMILY,
) {
  const anchorX = align === 'center' ? x + width / 2 : align === 'right' ? x + width : x
  // 先画一层极淡的偏移墨迹，再画主笔画：模拟油墨在纤维上的轻微扩散，仍保持清晰。
  context.save()
  context.font = serifFont(size, weight, family)
  context.textAlign = align
  context.textBaseline = 'middle'
  context.fillStyle = CLINIC_MINIMAL_THEME_TOKENS.ink
  context.globalAlpha = 0.07
  lines.forEach((line, index) => context.fillText(line, anchorX, top + lineHeight * (index + 0.5) + 0.7))
  context.globalAlpha = 0.97
  lines.forEach((line, index) => context.fillText(line, anchorX, top + lineHeight * (index + 0.5)))
  context.restore()
}

function fitSingle(
  context: CanvasRenderingContext2D,
  text: string,
  sizes: readonly number[],
  maxWidth: number,
  weight: number,
  family = SERIF_FAMILY,
) {
  for (const size of sizes) {
    context.font = serifFont(size, weight, family)
    const width = context.measureText(text).width
    if (width <= maxWidth) return { size, width, scale: 1 }
  }
  const size = sizes[sizes.length - 1] || 14
  context.font = serifFont(size, weight, family)
  const width = Math.max(1, context.measureText(text).width)
  return { size, width, scale: Math.min(1, maxWidth / width) }
}

function drawRule(context: CanvasRenderingContext2D, y: number, alpha: number, height = 1.2) {
  context.save()
  context.globalAlpha = alpha
  context.fillStyle = CLINIC_MINIMAL_THEME_TOKENS.rule
  context.fillRect(LAYOUT.marginLeft, y, LAYOUT.contentWidth, height)
  context.restore()
}

/** 灰度头像；加载失败时用昵称首字占位，绝不留下空白块。 */
function drawPortrait(context: CanvasRenderingContext2D, data: PrescriptionArtworkData, avatar: HTMLImageElement | null) {
  const centerX = LAYOUT.marginLeft + 30
  const centerY = 216
  const radius = 30
  if (avatar) {
    context.save()
    if ('filter' in context) context.filter = 'grayscale(1) contrast(1.05)'
    drawAvatar(context, avatar, centerX, centerY, radius)
    context.restore()
    return
  }
  context.save()
  context.strokeStyle = CLINIC_MINIMAL_THEME_TOKENS.softInk
  context.lineWidth = 1.2
  context.globalAlpha = 0.55
  context.beginPath()
  context.arc(centerX, centerY, radius, 0, Math.PI * 2)
  context.stroke()
  context.globalAlpha = 0.9
  context.fillStyle = CLINIC_MINIMAL_THEME_TOKENS.ink
  context.font = serifFont(26, 600)
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText(Array.from(data.user.nickname.trim())[0] || 'E', centerX, centerY + 1)
  context.restore()
}

export function drawClinicMinimalPrescriptionCanvas(
  canvas: HTMLCanvasElement,
  data: PrescriptionArtworkData,
  options: { avatar?: HTMLImageElement | null; scale?: number } = {},
) {
  const scale = Math.min(1, Math.max(0.15, options.scale ?? 1))
  canvas.width = Math.round(PRESCRIPTION_IMAGE_WIDTH * scale)
  canvas.height = Math.round(PRESCRIPTION_IMAGE_HEIGHT * scale)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('CANVAS_CONTEXT_UNAVAILABLE')
  context.setTransform(scale, 0, 0, scale, 0, 0)

  const tokens = CLINIC_MINIMAL_THEME_TOKENS
  const texts = prescriptionArtworkTexts(data)
  const { marginLeft, contentWidth } = LAYOUT

  paintPaper(context)

  // 页眉：品牌标识与文档类型，只用细线分隔，不添加边框或定位标记。
  drawLines(context, ['私家E院'], 40, 48, marginLeft, 86, 420, 'left', 600)
  drawLines(context, ['每日处方'], 26, 34, marginLeft + contentWidth - 260, 92, 260, 'right', 500)
  drawRule(context, 156, 0.82, 1.6)

  // 用户信息：灰度头像、昵称、UID、日期。
  drawPortrait(context, data, options.avatar ?? null)
  drawLines(context, [texts.nickname || '院友'], 36, 44, marginLeft + 82, 186, 560, 'left', 600)
  drawLines(context, [texts.uid], 24, 32, marginLeft + 82, 232, 560, 'left', 400, PRINT_LATIN_FAMILY)
  drawLines(context, [texts.date], 30, 38, marginLeft + contentWidth - 300, 196, 300, 'right', 500, PRINT_LATIN_FAMILY)

  drawRule(context, 292, 0.45, 1)

  // 处方主题：中等字重的宋体，不使用超粗黑体，也不加彩色下划线。
  const titleFit = fitSingle(context, texts.title || '今日处方', [62, 58, 54, 50, 46, 42, 38, 34, 30, 26], contentWidth, 600)
  context.save()
  context.translate(marginLeft, 344)
  context.scale(titleFit.scale, 1)
  drawLines(context, [texts.title || '今日处方'], titleFit.size, titleFit.size * 1.4, 0, 0, contentWidth, 'left', 600)
  context.restore()

  // 处方正文：直接排版正文，不加“处方正文”等字段标签。
  const bodyTop = 344 + Math.round(titleFit.size * 1.4) + 46
  const bodyBottom = 1168
  let bodySize = 36
  let bodyLines: string[] = []
  let bodyLineHeight = 0
  for (const size of [36, 34, 32, 30, 28, 26, 24, 22]) {
    context.font = serifFont(size, 400)
    const lines = wrapText(context, texts.quote, contentWidth)
    const lineHeight = size * 1.78
    if ((lines.length * lineHeight) <= (bodyBottom - bodyTop)) {
      bodySize = size
      bodyLines = lines
      bodyLineHeight = lineHeight
      break
    }
    bodySize = size
    bodyLines = lines
    bodyLineHeight = lineHeight
  }
  drawLines(context, bodyLines, bodySize, bodyLineHeight, marginLeft, bodyTop, contentWidth, 'left', 400)

  // 奖励：黑色油墨，不再使用红色强调，也不加“奖励”标签。
  const rewardTop = Math.min(bodyTop + bodyLines.length * bodyLineHeight + 54, 1248)
  const rewardFit = fitSingle(context, texts.reward, [40, 36, 32, 28, 24], contentWidth, 600)
  context.save()
  context.translate(marginLeft, rewardTop)
  context.scale(rewardFit.scale, 1)
  drawLines(context, [texts.reward], rewardFit.size, rewardFit.size * 1.4, 0, 0, contentWidth, 'left', 600)
  context.restore()

  // 页脚：细线、开具时间与最底部的处方编号。
  drawRule(context, 1338, 0.4, 1)
  if (data.issuedAtBeijing) {
    drawLines(context, [`开具时间 ${data.issuedAtBeijing}`], 19, 26, marginLeft, 1364, contentWidth, 'left', 400, PRINT_LATIN_FAMILY)
  }
  drawLines(context, ['私家E院 · 每日处方'], 19, 26, marginLeft + contentWidth - 320, 1364, 320, 'right', 400)
  const codeFit = fitSingle(context, texts.code, [24, 22, 20, 18, 16], 620, 400, PRINT_LATIN_FAMILY)
  context.save()
  context.translate(marginLeft, 1424)
  context.scale(codeFit.scale, 1)
  drawLines(context, [texts.code], codeFit.size, codeFit.size * 1.4, 0, 0, 620, 'left', 400, PRINT_LATIN_FAMILY)
  context.restore()

  // 整页极淡的印刷颗粒，让油墨与纸张处在同一质感层，不产生模糊或重影。
  context.save()
  context.globalAlpha = 0.16
  context.globalCompositeOperation = 'multiply'
  context.drawImage(getPaperTexture(), 0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT, 0, 0, PRESCRIPTION_IMAGE_WIDTH, PRESCRIPTION_IMAGE_HEIGHT)
  context.restore()

  return { theme: 'CLINIC_MINIMAL' as const, texts, tokens }
}
