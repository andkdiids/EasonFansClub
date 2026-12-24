/** Client safeguard only: server still identifies actual image and authorizes it.
 * Treat APNG/animated WebP as unsupported rather than flattening via canvas.
 */
export async function detectAvatarInputMotion(file: Blob): Promise<'gif' | 'unsupported-motion' | 'static'> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const tag = (offset: number, size: number) => String.fromCharCode(...bytes.subarray(offset, offset + size))
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (tag(0, 6) === 'GIF87a' || tag(0, 6) === 'GIF89a') return 'gif'
  if (bytes.length >= 12 && tag(0, 4) === 'RIFF' && tag(8, 4) === 'WEBP') {
    for (let i = 12; i + 8 <= bytes.length;) {
      const size = view.getUint32(i + 4, true)
      const type = tag(i, 4)
      if (type === 'ANIM' || type === 'ANMF' || (type === 'VP8X' && size >= 1 && (bytes[i+8] & 2))) return 'unsupported-motion'
      if (size > bytes.length - i - 8) break
      i += 8 + size + (size & 1)
    }
  }
  if (bytes.length >= 8 && bytes[0] === 137 && tag(1, 3) === 'PNG' && bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10) {
    for (let i = 8; i + 12 <= bytes.length;) {
      const size = view.getUint32(i, false)
      if (tag(i + 4, 4) === 'acTL') return 'unsupported-motion'
      if (size > bytes.length - i - 12) break
      i += 12 + size
    }
  }
  return 'static'
}
export function appendOriginalAvatarGif(form: FormData, file: File) {
  const gif = file.type === 'image/gif' ? file : new File([file], 'avatar.gif', { type: 'image/gif' })
  form.append('file', gif, gif.name)
}
