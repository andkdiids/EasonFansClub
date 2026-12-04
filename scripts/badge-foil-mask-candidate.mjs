import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const limitInputPixels = 4096 * 4096
const luminance = (r, g, b) => Math.round(.2126 * r + .7152 * g + .0722 * b)

/** Assemble a candidate from an independently authored grayscale map. Never selects or publishes foil automatically. */
export async function buildFoilCandidate(artwork, authoredMask) {
  const [art, stencil] = await Promise.all([artwork, authoredMask].map(data => (
    sharp(data, { limitInputPixels, animated: false }).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  )))
  const { width, height, channels } = art.info
  if (channels !== 4 || stencil.info.channels !== 4 || width !== stencil.info.width || height !== stencil.info.height) {
    throw new RangeError('Mask and artwork must have exactly the same pixel dimensions')
  }
  const pixels = Buffer.alloc(width * height * 4)
  let affected = 0, fullyTransparent = 0
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = art.data[i + 3]
    const level = alpha === 0 ? 0 : Math.round(luminance(stencil.data[i], stencil.data[i + 1], stencil.data[i + 2]) * (stencil.data[i + 3] / 255))
    pixels[i] = pixels[i + 1] = pixels[i + 2] = level
    pixels[i + 3] = alpha
    if (level > 0) affected += 1
    if (alpha === 0) fullyTransparent += 1
  }
  return {
    png: await sharp(pixels, { raw: { width, height, channels: 4 }, limitInputPixels }).png().toBuffer(),
    width, height, affected, fullyTransparent,
  }
}

async function main() {
  const [artworkPath, maskPath, candidatePath, ...extra] = process.argv.slice(2)
  if (!artworkPath || !maskPath || !candidatePath || extra.length) {
    throw new Error('Usage: node scripts/badge-foil-mask-candidate.mjs ORIGINAL.png AUTHORED-MASK.png CANDIDATE.png')
  }
  const candidate = await buildFoilCandidate(await readFile(artworkPath), await readFile(maskPath))
  await writeFile(candidatePath, candidate.png, { flag: 'wx' }) // Never overwrite source material.
  const { width, height, affected, fullyTransparent } = candidate
  console.log(JSON.stringify({ width, height, affected, fullyTransparent, status: 'MANUAL_VISUAL_REVIEW_REQUIRED' }))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
