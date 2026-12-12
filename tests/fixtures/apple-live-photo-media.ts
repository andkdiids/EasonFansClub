export const first = '3f1c2b44-1111-2222-3333-444455556666'
export const second = '99999999-8888-7777-6666-555544443333'
export const u16 = (value: number) => { const result = Buffer.alloc(2); result.writeUInt16BE(value); return result }
const u32 = (value: number) => { const result = Buffer.alloc(4); result.writeUInt32BE(value); return result }
export const bytes = (value: string) => Buffer.from(value, 'ascii')
const box = (type: string | Buffer, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts)
  return Buffer.concat([u32(body.length + 8), typeof type === 'string' ? bytes(type) : type, body])
}
const full = (version = 0) => Buffer.from([version, 0, 0, 0])
const ftyp = (brand: string) => box('ftyp', bytes(brand), u32(0), bytes(brand))
export const reader = (value: Buffer) => (offset: number, length: number) => value.subarray(offset, offset + length)

export function tiff(identifier: string) {
  const value = Buffer.from(`${identifier}\0`, 'ascii')
  const note = Buffer.concat([
    bytes('Apple iOS\0'), Buffer.from([0, 1]), bytes('MM'), u16(1),
    u16(0x11), u16(2), u32(value.length), u32(32), u32(0), value,
  ])
  return Buffer.concat([
    bytes('MM'), u16(42), u32(8),
    u16(1), u16(0x8769), u16(4), u32(1), u32(26), u32(0),
    u16(1), u16(0x927c), u16(7), u32(note.length), u32(44), u32(0), note,
  ])
}

export function jpeg(identifier: string) {
  const payload = Buffer.concat([bytes('Exif\0\0'), tiff(identifier)])
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), u16(payload.length + 2), payload, Buffer.from([0xff, 0xd9])])
}

export function heic(identifier: string) {
  const exif = Buffer.concat([u32(0), tiff(identifier)])
  const image = Buffer.alloc(5 * 1024 * 1024)
  const infe = (id: number, type: string) => box('infe', full(2), u16(id), u16(0), bytes(type), Buffer.from([0]))
  const iinf = box('iinf', full(), u16(2), infe(1, 'hvc1'), infe(2, 'Exif'))
  const makeMeta = (imageOffset: number, exifOffset: number) => {
    const item = (id: number, offset: number, length: number) => Buffer.concat([u16(id), u16(0), u16(1), u32(offset), u32(length)])
    const iloc = box('iloc', full(), Buffer.from([0x44, 0]), u16(2), item(1, imageOffset, image.length), item(2, exifOffset, exif.length))
    return box('meta', full(), iinf, iloc)
  }
  const header = ftyp('heic')
  const initial = makeMeta(0, 0)
  const imageOffset = header.length + initial.length + 8
  const meta = makeMeta(imageOffset, imageOffset + image.length)
  return Buffer.concat([header, meta, box('mdat', image, exif)])
}

export function movie(identifier: string, fullMeta: boolean) {
  const name = bytes('com.apple.quicktime.content.identifier')
  const key = Buffer.concat([u32(name.length + 8), bytes('mdta'), name])
  const keys = box('keys', full(), u32(1), key)
  const data = box('data', u32(1), u32(0), bytes(identifier))
  const list = box('ilst', box(u32(1), data))
  const meta = box('meta', ...(fullMeta ? [full()] : []), keys, list)
  const mvhdBody = Buffer.alloc(24); u32(1000).copy(mvhdBody, 12); u32(2500).copy(mvhdBody, 16)
  const tkhdBody = Buffer.alloc(84); u32(1080 * 65536).copy(tkhdBody, 76); u32(1920 * 65536).copy(tkhdBody, 80)
  const handler = Buffer.alloc(12); bytes('vide').copy(handler, 8)
  const track = box('trak', box('tkhd', tkhdBody), box('mdia', box('hdlr', handler)))
  return Buffer.concat([ftyp('qt  '), box('moov', box('mvhd', mvhdBody), track, meta)])
}
