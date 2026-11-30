/** Bounded, read-only metadata parsing for an Apple still/MOV pair. */
export type MediaReadAt = (offset: number, length: number) => Uint8Array

type Box = { start: number; body: number; end: number; type: string }
const MAX_METADATA = 4 * 1024 * 1024
const MAX_ENTRIES = 4096
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function read(size: number, get: MediaReadAt, offset: number, length: number) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || length > MAX_METADATA || offset + length > size) return undefined
  try {
    const bytes = get(offset, length)
    return bytes.length === length ? bytes : undefined
  } catch {
    return undefined
  }
}

function number(bytes: Uint8Array, offset: number, length: number, little = false): number | undefined {
  if (length < 0 || length > 8 || offset < 0 || offset + length > bytes.length) return undefined
  let result = 0
  for (let index = 0; index < length; index++) result = result * 256 + bytes[offset + (little ? length - 1 - index : index)]
  return Number.isSafeInteger(result) ? result : undefined
}

function text(bytes: Uint8Array, start: number, length: number) {
  let result = ''
  for (let index = start; index < start + length && index < bytes.length; index++) result += String.fromCharCode(bytes[index])
  return result
}

function listBoxes(size: number, get: MediaReadAt, start: number, end: number): Box[] {
  const result: Box[] = []
  let cursor = start
  while (cursor + 8 <= end && result.length < MAX_ENTRIES) {
    const header = read(size, get, cursor, Math.min(16, end - cursor))
    if (!header || header.length < 8) break
    let length = number(header, 0, 4)
    let headerLength = 8
    if (length === 1) { length = number(header, 8, 8); headerLength = 16 }
    else if (length === 0) length = end - cursor
    if (length === undefined || length < headerLength || cursor + length > end) break
    result.push({ start: cursor, body: cursor + headerLength, end: cursor + length, type: text(header, 4, 4) })
    cursor += length
  }
  return result
}

function memory(bytes: Uint8Array): MediaReadAt {
  return (offset, length) => bytes.subarray(offset, offset + length)
}

function makerNoteIdentifier(note: Uint8Array) {
  if (note.length < 16 || text(note, 0, 10) !== 'Apple iOS\0') return undefined
  const order = text(note, 12, 2)
  if (order !== 'MM' && order !== 'II') return undefined
  const little = order === 'II'
  const count = number(note, 14, 2, little)
  if (count === undefined || count > 512 || 16 + count * 12 + 4 > note.length) return undefined
  for (let index = 0; index < count; index++) {
    const entry = 16 + index * 12
    if (number(note, entry, 2, little) !== 0x11 || number(note, entry + 2, 2, little) !== 2) continue
    const length = number(note, entry + 4, 4, little)
    const offset = number(note, entry + 8, 4, little)
    if (length === undefined || offset === undefined || length < 36 || length > 64 || offset + length > note.length) return undefined
    const value = text(note, offset, length).replace(/\0+$/, '')
    return UUID.test(value) ? value.toLowerCase() : undefined
  }
  return undefined
}

function tiffIdentifier(bytes: Uint8Array) {
  if (bytes.length < 8) return undefined
  const order = text(bytes, 0, 2)
  if (order !== 'MM' && order !== 'II') return undefined
  const little = order === 'II'
  if (number(bytes, 2, 2, little) !== 42) return undefined
  const ifd = number(bytes, 4, 4, little)
  if (ifd === undefined) return undefined
  const entry = (offset: number, tag: number) => {
    const count = number(bytes, offset, 2, little)
    if (count === undefined || count > 512 || offset + 2 + count * 12 + 4 > bytes.length) return undefined
    for (let index = 0; index < count; index++) {
      const current = offset + 2 + index * 12
      if (number(bytes, current, 2, little) === tag) return current
    }
    return undefined
  }
  const exifPointer = entry(ifd, 0x8769)
  if (exifPointer === undefined || number(bytes, exifPointer + 2, 2, little) !== 4 || number(bytes, exifPointer + 4, 4, little) !== 1) return undefined
  const exifIfd = number(bytes, exifPointer + 8, 4, little)
  if (exifIfd === undefined) return undefined
  const maker = entry(exifIfd, 0x927c)
  if (maker === undefined || ![1, 7].includes(number(bytes, maker + 2, 2, little) ?? -1)) return undefined
  const length = number(bytes, maker + 4, 4, little)
  const offset = number(bytes, maker + 8, 4, little)
  if (length === undefined || offset === undefined || length < 16 || offset + length > bytes.length) return undefined
  return makerNoteIdentifier(bytes.subarray(offset, offset + length))
}

function jpegIdentifier(size: number, get: MediaReadAt) {
  let cursor = 2
  for (let count = 0; count < MAX_ENTRIES && cursor + 4 <= size; count++) {
    let marker = read(size, get, cursor, 2)
    if (!marker || marker[0] !== 0xff) return undefined
    while (marker[1] === 0xff && cursor + 3 <= size) { cursor++; marker = read(size, get, cursor, 2); if (!marker) return undefined }
    if (marker[1] === 0xda || marker[1] === 0xd9) return undefined
    if (marker[1] === 0x01 || (marker[1] >= 0xd0 && marker[1] <= 0xd7)) { cursor += 2; continue }
    const lengthBytes = read(size, get, cursor + 2, 2)
    const length = lengthBytes && number(lengthBytes, 0, 2)
    if (length === undefined || length < 2 || cursor + 2 + length > size) return undefined
    if (marker[1] === 0xe1) {
      const payload = read(size, get, cursor + 4, length - 2)
      if (payload && text(payload, 0, 6) === 'Exif\0\0') {
        const identifier = tiffIdentifier(payload.subarray(6))
        if (identifier) return identifier
      }
    }
    cursor += 2 + length
  }
  return undefined
}

function heicIdentifier(size: number, get: MediaReadAt) {
  const meta = listBoxes(size, get, 0, size).find(box => box.type === 'meta')
  if (!meta || meta.end - meta.start > MAX_METADATA) return undefined
  const metadata = read(size, get, meta.start, meta.end - meta.start)
  if (!metadata) return undefined
  const source = memory(metadata)
  const children = listBoxes(metadata.length, source, meta.body - meta.start + 4, metadata.length)
  const info = children.find(box => box.type === 'iinf')
  const locations = children.find(box => box.type === 'iloc')
  if (!info || !locations) return undefined
  const infoVersion = metadata[info.body]
  const infoOffset = info.body + 4 + (infoVersion === 0 ? 2 : 4)
  const ids = new Set<number>()
  for (const box of listBoxes(metadata.length, source, infoOffset, info.end)) {
    if (box.type !== 'infe' || box.body + 12 > box.end) continue
    const version = metadata[box.body]
    const idSize = version === 2 ? 2 : version === 3 ? 4 : 0
    if (!idSize) continue
    const id = number(metadata, box.body + 4, idSize)
    if (id !== undefined && text(metadata, box.body + 4 + idSize + 2, 4) === 'Exif') ids.add(id)
  }
  if (!ids.size) return undefined
  const version = metadata[locations.body]
  if (version > 2 || locations.body + 8 > locations.end) return undefined
  const sizes = metadata[locations.body + 4]
  const sizes2 = metadata[locations.body + 5]
  const offsetSize = sizes >> 4, lengthSize = sizes & 15, baseSize = sizes2 >> 4
  const indexSize = version === 0 ? 0 : sizes2 & 15
  if ([offsetSize, lengthSize, baseSize, indexSize].some(value => value > 8)) return undefined
  let cursor = locations.body + 6
  const countSize = version < 2 ? 2 : 4
  const itemCount = number(metadata, cursor, countSize)
  if (itemCount === undefined || itemCount > MAX_ENTRIES) return undefined
  cursor += countSize
  const take = (length: number) => {
    if (cursor + length > locations.end) return undefined
    const result = number(metadata, cursor, length)
    cursor += length
    return result
  }
  for (let item = 0; item < itemCount; item++) {
    const id = take(version < 2 ? 2 : 4)
    const method = version === 0 ? 0 : take(2)
    const dataReference = take(2), base = take(baseSize), count = take(2)
    if (id === undefined || method === undefined || dataReference === undefined || base === undefined || count === undefined || count > 128) return undefined
    const extents: { offset: number; length: number }[] = []
    let total = 0
    for (let extent = 0; extent < count; extent++) {
      if (indexSize && take(indexSize) === undefined) return undefined
      const offset = take(offsetSize), length = take(lengthSize)
      if (offset === undefined || length === undefined) return undefined
      total += length
      if (ids.has(id) && total > MAX_METADATA) return undefined
      extents.push({ offset, length })
    }
    if (!ids.has(id) || dataReference !== 0 || ![0, 1].includes(method & 15)) continue
    const idat = children.find(box => box.type === 'idat')
    if ((method & 15) === 1 && !idat) continue
    const payload = new Uint8Array(total)
    let written = 0
    for (const extent of extents) {
      const absolute = (method & 15) === 1 ? meta.start + idat!.body + base + extent.offset : base + extent.offset
      const chunk = read(size, get, absolute, extent.length)
      if (!chunk || ((method & 15) === 1 && absolute + extent.length > meta.start + idat!.end)) return undefined
      payload.set(chunk, written)
      written += chunk.length
    }
    const offset = number(payload, 0, 4)
    if (offset === undefined || 4 + offset >= payload.length) continue
    const identifier = tiffIdentifier(payload.subarray(4 + offset))
    if (identifier) return identifier
  }
  return undefined
}

/** Read only EXIF metadata; never decode or execute the selected image. */
export function readAppleStillIdentifier(size: number, get: MediaReadAt) {
  const header = read(size, get, 0, Math.min(size, 16))
  if (!header || header.length < 12) return undefined
  if (header[0] === 0xff && header[1] === 0xd8) return jpegIdentifier(size, get)
  if (text(header, 4, 4) === 'ftyp' && ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(text(header, 8, 4).toLowerCase())) return heicIdentifier(size, get)
  return undefined
}

function movieMetaIdentifier(bytes: Uint8Array, box: Box) {
  const get = memory(bytes)
  for (const start of [box.body, box.body + 4]) {
    const children = listBoxes(bytes.length, get, start, box.end)
    const keys = children.find(child => child.type === 'keys')
    const list = children.find(child => child.type === 'ilst')
    if (!keys || !list || keys.body + 8 > keys.end) continue
    const count = number(bytes, keys.body + 4, 4)
    if (count === undefined || count > MAX_ENTRIES) return undefined
    let cursor = keys.body + 8
    const indexes = new Set<number>()
    for (let index = 1; index <= count; index++) {
      const length = number(bytes, cursor, 4)
      if (length === undefined || length < 8 || cursor + length > keys.end) return undefined
      if (text(bytes, cursor + 4, 4) === 'mdta' && text(bytes, cursor + 8, length - 8) === 'com.apple.quicktime.content.identifier') indexes.add(index)
      cursor += length
    }
    const found = new Set<string>()
    for (const item of listBoxes(bytes.length, get, list.body, list.end)) {
      const index = number(bytes, item.start + 4, 4)
      if (index === undefined || !indexes.has(index)) continue
      for (const data of listBoxes(bytes.length, get, item.body, item.end)) {
        if (data.type !== 'data' || data.body + 8 > data.end || data.end - data.body > 72) continue
        const value = text(bytes, data.body + 8, data.end - data.body - 8).replace(/\0+$/, '')
        if (UUID.test(value)) found.add(value.toLowerCase())
      }
    }
    if (found.size === 1) return [...found][0]
    if (found.size > 1) return undefined
  }
  return undefined
}

/** Read QuickTime key/value boxes; do not infer pairs from names or order. */
export function readAppleVideoIdentifier(size: number, get: MediaReadAt) {
  const movie = listBoxes(size, get, 0, size).find(box => box.type === 'moov')
  if (!movie || movie.end - movie.start > MAX_METADATA) return undefined
  const bytes = read(size, get, movie.start, movie.end - movie.start)
  if (!bytes) return undefined
  const source = memory(bytes)
  const root = listBoxes(bytes.length, source, 0, bytes.length)[0]
  if (!root || root.type !== 'moov') return undefined
  const children = listBoxes(bytes.length, source, root.body, root.end)
  const containers = [...children.filter(box => box.type === 'meta')]
  for (const udta of children.filter(box => box.type === 'udta')) containers.push(...listBoxes(bytes.length, source, udta.body, udta.end).filter(box => box.type === 'meta'))
  for (const meta of containers) {
    const identifier = movieMetaIdentifier(bytes, meta)
    if (identifier) return identifier
  }
  return undefined
}
