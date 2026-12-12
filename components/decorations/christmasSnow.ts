// Interleave the four shapes even on a low-density viewport; positions are random independently.
export const christmasSnowMix = ['dot', 'flake', 'crystal', 'soft', 'dot', 'flake', 'dot', 'flake', 'dot', 'flake', 'dot', 'flake', 'dot', 'flake', 'dot', 'crystal', 'flake', 'dot', 'flake', 'dot'] as const
export type SnowKind = typeof christmasSnowMix[number]
export const christmasSnowSizes: Record<SnowKind, readonly [number, number]> = {
  dot: [1, 3], flake: [4, 8], crystal: [6, 10], soft: [2, 4],
}

export function isQuietSnowRoute(pathname: string) {
  return /^\/(?:post\/|posts\/[^/]+|forum\/(?:post\/)?[^/]+|friends|notifications|games|entertainment|shun-master|salon\/|clinic\/)/.test(pathname)
}

export function paintChristmasSnowAtlas(canvas: HTMLCanvasElement, dark: boolean) {
  const cell = 32
  const kinds: SnowKind[] = ['dot', 'flake', 'crystal', 'soft']
  canvas.width = cell * kinds.length
  canvas.height = cell
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const color = dark ? '#fff0d8' : '#ab987b'
  for (const [i, kind] of kinds.entries()) {
    ctx.save()
    ctx.translate(i * cell + cell / 2, cell / 2)
    ctx.strokeStyle = ctx.fillStyle = color
    ctx.lineCap = 'round'
    if (kind === 'dot' || kind === 'soft') {
      if (kind === 'soft') {
        const fade = ctx.createRadialGradient(0, 0, 0, 0, 0, 15)
        fade.addColorStop(0, color)
        fade.addColorStop(.45, color)
        fade.addColorStop(1, 'transparent')
        ctx.fillStyle = fade
      }
      ctx.beginPath()
      ctx.arc(0, 0, kind === 'soft' ? 15 : 13, 0, 2 * Math.PI)
      ctx.fill()
    } else {
      const ice = kind === 'crystal'
      ctx.lineWidth = ice ? 1.5 : 2.0
      ctx.beginPath()
      for (let j = 0; j < 6; j++) {
        const tip = 13.3 + (j % 3 - 1) * .6
        ctx.moveTo(0, 0)
        ctx.lineTo(tip, 0)
        const branch = (x: number, length: number, rise: number) => {
          ctx.moveTo(x - length, -rise)
          ctx.lineTo(x, 0)
          ctx.lineTo(x - length + .35, rise)
        }
        branch(9.7, 3.7, 3.4)
        if (ice) branch(6.0, 2.1, 2.5)
        ctx.rotate(Math.PI / 3)
      }
      ctx.stroke()
      if (ice) {
        ctx.beginPath()
        for (let j = 0; j < 6; j++) {
          const a = Math.PI * j / 3
          const x = Math.cos(a) * 4, y = Math.sin(a) * 4
          if (j === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
        ctx.closePath()
        ctx.stroke()
      }
    }
    ctx.restore()
  }
  return { cell, frames: { dot: 0, flake: 1, crystal: 2, soft: 3 } } as const
}
