import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { NextResponse } from 'next/server'
import { uploadSiteImage } from '@/lib/site-media-storage'
import { rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'
import { redemptionNoStoreHeaders } from '@/lib/redemption-api'

export const dynamic='force-dynamic'
export const runtime='nodejs'
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:redemptionNoStoreHeaders})

export async function POST(request:Request){
 const invalid=rejectInvalidRequestOrigin(request)
 if(invalid)return invalid
 const guard=await requireAdmin('redemption_code_manage')
 if(!guard.user)return guard.response
 const maxBytes=8*1024*1024
 const declared=Number(request.headers.get('content-length'))
 if(declared>maxBytes+64*1024)return reply({message:'请选择不超过 8 MB 的封面'},413)
 const file=(await request.formData().catch(()=>null))?.get('file')
 if(!(file instanceof File)||file.size<1||file.size>maxBytes)return reply({message:'请选择不超过 8 MB 的封面'},400)
 try{
  const image=sharp(Buffer.from(await file.arrayBuffer()),{failOn:'error',limitInputPixels:4096*4096})
  const meta=await image.metadata()
  if(!meta.format||!['jpeg','png','webp','heif','avif'].includes(meta.format)||!meta.width||!meta.height||meta.width>4096||meta.height>4096) return reply({message:'请选择有效的 JPG、PNG、WebP 或 AVIF 图片'},400)
  const body=await image.rotate().resize({width:1200,height:1200,fit:'inside',withoutEnlargement:true}).webp({quality:84}).toBuffer()
  const url=await uploadSiteImage({key:'redemption-packets/'+randomUUID()+'.webp',body,contentType:'image/webp'})
  return reply({url})
 }catch(e){console.error('[redemption-packet.cover]',e);return reply({message:'封面处理或存储失败，请重试'},502)}
}
