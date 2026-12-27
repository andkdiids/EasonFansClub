import { MAX_CONTENT_IMAGES } from '@/lib/content-images'
import { detectImageContainer } from '@/lib/live-photo-probe'

export const MAX_DESKTOP_PHOTO_DROP_FILES = MAX_CONTENT_IMAGES * 2
export const DESKTOP_IMAGE_DROP_QUERY = '(min-width: 768px) and (any-pointer: fine)'

export function hasExternalFileDrag(transfer: DataTransfer | null) {
  return Boolean(transfer && (Array.from(transfer.types).includes('Files') ||
    Array.from(transfer.items || []).some(item=>item.kind==='file')))
}

export type DroppedFiles = { files: File[]; error?: never } | { files?: never; error: string }

/** File objects only; never navigate to URI/text drops or recursively traverse folders. */
export function readDroppedFiles(transfer: DataTransfer, maxFiles: number): DroppedFiles {
  const items = Array.from(transfer.items || []).filter(item=>item.kind==='file')
  if (items.length > maxFiles || transfer.files.length > maxFiles) return { error:`一次最多拖入 ${maxFiles} 个文件，请分批选择。` }
  for (const item of items) {
    try {
      if (item.webkitGetAsEntry?.()?.isDirectory) return { error:'不支持拖入文件夹，请选择文件夹中的图片文件。' }
    } catch { return { error:'无法读取拖入的文件，请重新选择。' } }
  }
  const files = Array.from(transfer.files)
  // On browsers without FileSystemEntry, an empty directory may be exposed
  // as a zero-byte file. A real supported image cannot be zero bytes.
  if (!files.length || files.some(file=>file.size<=0)) return { error:'无法读取拖入的图片，请选择有效文件，不要拖入文件夹。' }
  return { files }
}

/** Inspect only the small container header, preserving bytes and original filename. */
export async function droppedImageMime(file: File) {
  const bytes=new Uint8Array(await file.slice(0,64).arrayBuffer())
  const ascii=(start:number,length:number)=>String.fromCharCode(...bytes.subarray(start,start+length))
  if(bytes.length>=3 && bytes[0]===255 && bytes[1]===216 && bytes[2]===255)return 'image/jpeg'
  if(bytes.length>=8 && [137,80,78,71,13,10,26,10].every((value,index)=>bytes[index]===value))return 'image/png'
  if(bytes.length>=12 && ascii(0,4)==='RIFF' && ascii(8,4)==='WEBP')return 'image/webp'
  if(bytes.length>=6 && /^GIF8[79]a$/.test(ascii(0,6)))return 'image/gif'
  if(bytes.length>=12 && ascii(4,4)==='ftyp'){
    const brands=[ascii(8,4)]
    for(let index=16;index+4<=bytes.length;index+=4)brands.push(ascii(index,4))
    if(brands.some(brand=>brand==='avif'||brand==='avis'))return 'image/avif'
    if(detectImageContainer(bytes)==='heic')return 'image/heic'
  }
  return null
}

export async function normalizeDroppedImageTypes(files: readonly File[]) {
  return Promise.all(files.map(async file=>{
    const mime=await droppedImageMime(file)
    return mime && file.type!==mime ? new File([file],file.name,{type:mime,lastModified:file.lastModified}) : file
  }))
}
