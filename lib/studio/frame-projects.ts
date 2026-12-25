import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { parseFrameDocument } from '@/lib/studio/frame-document'
import { FrameMarketError, withFrameTransactionRetry } from '@/lib/avatar-frame-market'

export async function saveFrameDraft(ownerId:string,input:{projectId?:string;requestKey?:string;expectedVersion?:number;title:string;description?:string;document:unknown},db:PrismaClient=prisma){
 const document=parseFrameDocument(input.document)
 if(!document||typeof input.title!=='string'||input.title.length>80||(input.description?.length??0)>500)throw new FrameMarketError('INVALID_FRAME_DRAFT',400)
 if(!input.projectId&&(!input.requestKey||!/^[a-zA-Z0-9_-]{8,100}$/.test(input.requestKey)))throw new FrameMarketError('DRAFT_REQUEST_KEY_REQUIRED',400)
 const title=input.title.trim()||'未命名头像框',description=input.description?.trim()||null
 const id=input.projectId||createHash('sha256').update(`frame-draft:${ownerId}:${input.requestKey}`).digest('hex')
 const data=JSON.parse(JSON.stringify(document)) as Prisma.InputJsonValue
 const assetIds=[...new Set(document.layers.map(l=>l.assetId))].sort()
 return withFrameTransactionRetry(()=>db.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM User WHERE id=${ownerId} FOR UPDATE`
  for(const assetId of assetIds)await tx.$queryRaw`SELECT id FROM FrameMarketAsset WHERE id=${assetId} FOR UPDATE`
  const assets=await tx.frameMarketAsset.findMany({where:{id:{in:assetIds},ownerId,purpose:{in:['ORIGINAL','DECORATION']}}})
  if(assets.reduce((total,asset)=>total+asset.bytes,0)>10*1024*1024)throw new FrameMarketError('PROJECT_ASSETS_TOO_LARGE',413)
  if(assets.length!==assetIds.length)throw new FrameMarketError('ASSET_OWNERSHIP_INVALID',403)
  const current=await tx.studioProject.findUnique({where:{id}})
  if(current&&(current.userId!==ownerId||current.toolSlug!=='avatar-frame'))throw new FrameMarketError('PROJECT_NOT_FOUND',404)
  if(current&&!input.projectId){
    if(JSON.stringify(parseFrameDocument(current.data))!==JSON.stringify(document)||current.title!==title||current.description!==description)throw new FrameMarketError('DRAFT_IDEMPOTENCY_CONFLICT')
    return current
  }
  if(current&&current.version!==input.expectedVersion){
    // A lost update response may be retried once against precisely the same saved snapshot.
    if(current.version===(input.expectedVersion??-2)+1&&JSON.stringify(parseFrameDocument(current.data))===JSON.stringify(document)&&current.title===title&&current.description===description)return current
    throw new FrameMarketError('DRAFT_VERSION_CHANGED')
  }
  if(input.projectId&&!current)throw new FrameMarketError('PROJECT_NOT_FOUND',404)
  const project=current?await tx.studioProject.update({where:{id},data:{title,description,data,version:{increment:1},visibility:'PRIVATE',reviewStatus:'NONE'}}):await tx.studioProject.create({data:{id,userId:ownerId,toolSlug:'avatar-frame',title,description,data,visibility:'PRIVATE'}})
  // Draft references are separate from immutable submission-version references.
  await tx.frameAssetReference.deleteMany({where:{projectId:id,submissionId:null,assetId:{notIn:assetIds}}})
  for(const assetId of assetIds){const refId=createHash('sha256').update(`draft:${id}:${assetId}`).digest('hex');await tx.frameAssetReference.upsert({where:{id:refId},create:{id:refId,assetId,projectId:id},update:{}})}
  return project
 },{timeout:20000,maxWait:15000}))
}

export async function submitFrameProject(ownerId:string,input:{projectId:string;expectedVersion:number;finalAssetId:string;copyrightDeclaration:string;aiDeclaration:unknown},db:PrismaClient=prisma){
 const aiDeclaration=typeof input.aiDeclaration==='string'?input.aiDeclaration.trim():''
 if(aiDeclaration!=='是'&&aiDeclaration!=='否')throw new FrameMarketError('AI_DECLARATION_REQUIRED',400)
 if(typeof input.copyrightDeclaration!=='string'||!input.copyrightDeclaration.trim()||input.copyrightDeclaration.length>1000)throw new FrameMarketError('COPYRIGHT_DECLARATION_REQUIRED',400)
 return withFrameTransactionRetry(()=>db.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM User WHERE id=${ownerId} FOR UPDATE`
  const project=await tx.studioProject.findUnique({where:{id:input.projectId}})
  if(!project||project.userId!==ownerId||project.toolSlug!=='avatar-frame')throw new FrameMarketError('PROJECT_NOT_FOUND',404)
  if(project.version!==input.expectedVersion)throw new FrameMarketError('DRAFT_VERSION_CHANGED')
  const previous=await tx.frameSubmission.findUnique({where:{projectId_version:{projectId:project.id,version:project.version}}})
  if(previous){if(previous.aiDeclaration!==aiDeclaration||previous.finalAssetId!==input.finalAssetId||previous.copyrightDeclaration!==input.copyrightDeclaration)throw new FrameMarketError('SUBMISSION_IDEMPOTENCY_CONFLICT');return previous}
  const doc=parseFrameDocument(project.data);if(!doc||!doc.layers.length)throw new FrameMarketError('EMPTY_FRAME_DOCUMENT',400)
  if(doc.mode==='AUTO_CROP'&&!doc.cropEnabled)throw new FrameMarketError('CROP_NOT_APPLIED',400)
  const sourceIds=[...new Set(doc.layers.map(l=>l.assetId))]
  const allIds=[...new Set([...sourceIds,input.finalAssetId])].sort()
  for(const id of allIds)await tx.$queryRaw`SELECT id FROM FrameMarketAsset WHERE id=${id} FOR UPDATE`
  const owned=await tx.frameMarketAsset.findMany({where:{id:{in:allIds},ownerId,purpose:{in:['ORIGINAL','DECORATION','FINAL']}}})
  if(owned.length!==allIds.length||owned.find(a=>a.id===input.finalAssetId)?.purpose!=='FINAL')throw new FrameMarketError('ASSET_OWNERSHIP_INVALID',403)
  const submission=await tx.frameSubmission.create({data:{projectId:project.id,creatorId:ownerId,version:project.version,finalAssetId:input.finalAssetId,name:project.title,description:project.description||'',copyrightDeclaration:input.copyrightDeclaration,aiDeclaration,aiDeclaredAt:new Date(),document:project.data as Prisma.InputJsonValue,sourceAssetIds:sourceIds,status:'PENDING'}})
  await tx.studioProject.update({where:{id:project.id},data:{reviewStatus:'PENDING'}})
  for(const assetId of allIds){const id=createHash('sha256').update(`submission:${submission.id}:${assetId}`).digest('hex');await tx.frameAssetReference.create({data:{id,assetId,projectId:project.id,submissionId:submission.id}})}
  return submission
 },{timeout:20000,maxWait:15000}))
}
