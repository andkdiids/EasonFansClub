const SIDE = 72
const TOP = 54
const BOTTOM = 82

/** Composition geometry follows the completed in-page machine (480×258 SVG).
 * Keep the original art at its native size and place it on exact integer pixels. */
export function prescriptionPrinterGeometry(paperWidth: number, paperHeight: number) {
  const machineWidth = Math.round(paperWidth / 0.595)
  const machineHeight = machineWidth * 258 / 480
  const width = machineWidth + SIDE * 2
  const paperTop = Math.round(TOP + machineHeight - machineWidth * 0.119)
  const height = paperTop + paperHeight + BOTTOM
  return { machineWidth, machineHeight, width, height, paperTop, paperLeft: Math.round((width - paperWidth) / 2) }
}

async function decodePaper(source: string) {
  const image = new Image()
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve()
    image.onerror = () => reject(new Error('PRESCRIPTION_ORIGINAL_PAPER_LOAD_FAILED'))
    image.src = source
  })
  return image
}

async function rasterizeChassis(svg: SVGSVGElement, machineWidth: number, machineHeight: number) {
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute('width', String(machineWidth))
  clone.setAttribute('height', String(Math.round(machineHeight)))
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

/** The printer adds a frame around the actual paper; it never draws paper content. */
export async function renderPrescriptionPrinterImage(original: Readonly<{ dataUrl: string }>, chassis: SVGSVGElement) {
  if (document.fonts?.ready) await document.fonts.ready
  const paper = await decodePaper(original.dataUrl)
  const geometry = prescriptionPrinterGeometry(paper.naturalWidth, paper.naturalHeight)
  const { machineWidth, machineHeight, width, height, paperTop, paperLeft } = geometry
  const machine = await rasterizeChassis(chassis, machineWidth, machineHeight)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('PRESCRIPTION_PRINTER_CANVAS_UNAVAILABLE')
  const background = context.createLinearGradient(0, 0, width, height)
  background.addColorStop(0, '#30363d')
  background.addColorStop(1, '#1a2027')
  context.fillStyle = background
  context.fillRect(0, 0, width, height)
  const glow = context.createRadialGradient(width / 2, machineHeight / 2, 0, width / 2, machineHeight / 2, machineWidth / 2)
  glow.addColorStop(0, '#a47a49aa')
  glow.addColorStop(1, '#a47a4900')
  context.fillStyle = glow
  context.fillRect(0, 0, width, height)
  context.drawImage(machine, SIDE, TOP, machineWidth, machineHeight)
  // Shadow sits outside the bitmap. No filter, mask, resampling, or overlay affects the paper.
  context.shadowColor = '#0b121cb3'
  context.shadowBlur = 22
  context.shadowOffsetY = 12
  context.drawImage(paper, paperLeft, paperTop)
  return { dataUrl: canvas.toDataURL('image/png'), width, height }
}
