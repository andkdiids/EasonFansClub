import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/security'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { prisma } from '@/lib/prisma'
import { getCosObject } from '@/lib/tencent-cos'
export const runtime='nodejs'
export async function GET(_request:Request,{params}:{params:Promise<{assetId:string}>}){
 const guard=await requireUser();if(!guard.user)return guard.response
 const {assetId}=await params
 const asset=await prisma.frameMarketAsset.findUnique({where:{id:assetId}})
 if(!asset||asset.purpose==='DELETING'||(asset.ownerId!==guard.user.id&&!await hasAdminPermission(guard.user,'avatar_frame_manage')))return NextResponse.json({code:'ASSET_NOT_FOUND'},{status:404})
 try{
  const bytes=await getCosObject(asset.storageKey)
  if(bytes.length!==asset.bytes||createHash('sha256').update(bytes).digest('hex')!==asset.sha256)throw Error('ASSET_INTEGRITY_FAILED')
  const meta=await sharp(bytes,{limitInputPixels:40000000}).metadata()
  return new Response(new Uint8Array(bytes),{headers:{'Content-Type':`image/${meta.format==='jpeg'?'jpeg':meta.format==='webp'?'webp':'png'}`,'Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff'}})
 }catch{return NextResponse.json({code:'ASSET_UNAVAILABLE',message:'素材暂不可用，请稍后重试'},{status:503})}
}
