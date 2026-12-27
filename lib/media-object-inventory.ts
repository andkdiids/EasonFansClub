import { createHash } from 'node:crypto'
import type { MediaObjectInventory, PrismaClient } from '@prisma/client'

/** Storage acknowledgement captured by the actual server-side uploader.
 * No client URLs, keys or claimed MIME values are accepted by this function.
 * This is an observation of a successful PUT, NOT proof of COS versioning,
 * exclusivity, reference coverage, or permission to delete an object. */
export type MediaUploadObservation = Readonly<{
  backend: 'COS'
  bucket: string
  region: string
  objectKey: string
  sha256: string
  bytes: number
  contentType: string
}>

const roles = [
  ['source.webp', 'SOURCE'],
  ['thumb-md.webp', 'THUMB_MD'],
  ['card.webp', 'CARD'],
  ['large.webp', 'LARGE'],
] as const
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const opaqueOwner = /^[a-zA-Z0-9_-]{1,191}$/
const bucketName = /^[a-z0-9-]{1,191}$/
const regionName = /^[a-z0-9-]{1,64}$/
const sha = /^[0-9a-f]{64}$/

export function buildContentImageInventoryRows(ownerId:string, familyId:string, observations:readonly MediaUploadObservation[]) {
  if (!opaqueOwner.test(ownerId) || !uuid.test(familyId) || observations.length !== roles.length) throw new Error('INVALID_CONTENT_MEDIA_OBSERVATIONS')
  const prefix = 'content/' + ownerId + '/' + familyId + '/'
  const byKey = new Map(observations.map(value => [value.objectKey, value]))
  const first = observations[0]
  if (byKey.size !== roles.length || !bucketName.test(first.bucket) || !regionName.test(first.region)) throw new Error('INVALID_CONTENT_MEDIA_OBSERVATIONS')
  return roles.map(([filename,role])=>{
    const item = byKey.get(prefix + filename)
    if (!item || item.backend !== 'COS' || item.bucket !== first.bucket || item.region !== first.region ||
        item.contentType !== 'image/webp' || !sha.test(item.sha256) || !Number.isSafeInteger(item.bytes) ||
        item.bytes < 1 || item.bytes > 2147483647) throw new Error('INVALID_CONTENT_MEDIA_OBSERVATIONS')
    // Case-sensitive, exact physical storage coordinates and server upload
    // generation. Never match an arbitrary client URL or a prefix alone.
    const id = createHash('sha256').update(JSON.stringify([item.backend,item.bucket,item.region,item.objectKey,familyId])).digest('hex')
    return {id, familyId, backend:item.backend, bucket:item.bucket, region:item.region, objectKey:item.objectKey,
      sha256:item.sha256, bytes:item.bytes, contentType:item.contentType, producer:'CONTENT_IMAGE_WEBP', role}
  })
}

type InventoryDb = Pick<PrismaClient,'$transaction'>
export async function recordContentImageInventory(db:InventoryDb, ownerId:string, familyId:string, observations:readonly MediaUploadObservation[]) {
  const rows=buildContentImageInventoryRows(ownerId,familyId,observations)
  return db.$transaction(async tx=>{
    // Existing immutable families only need a current shared read. Do not
    // replay INSERT IGNORE against their unique keys: a held exclusive lock
    // can leave the driver waiting past the interactive transaction timeout.
    // NOWAIT fails closed at the lock itself while concurrent readers coexist.
    const readFamily=()=>tx.$queryRaw<MediaObjectInventory[]>`
      SELECT id,familyId,backend,bucket,region,objectKey,sha256,bytes,contentType,producer,role,observedAt
      FROM MediaObjectInventory WHERE familyId=${familyId} FOR SHARE NOWAIT
    `
    let stored=await readFamily()
    if(stored.length===0){
      await tx.mediaObjectInventory.createMany({data:rows,skipDuplicates:true})
      stored=await readFamily()
    }
    if(stored.length!==rows.length)throw new Error('CONTENT_MEDIA_OBSERVATION_CONFLICT')
    const byId=new Map(stored.map(r=>[r.id,r]))
    // Duplicates are only valid if the immutable stored proof is identical.
    // No overwrite, partial family, or hash collision may be accepted.
    for(const row of rows) {
      const found=byId.get(row.id)
      if (!found || Object.entries(row).some(([k,v])=>found[k as keyof typeof row]!==v)) throw new Error('CONTENT_MEDIA_OBSERVATION_CONFLICT')
    }
    return rows.length
  },{maxWait:250,timeout:1000,isolationLevel: 'ReadCommitted'})
}

/** Only best-effort observation, never a new bottleneck for publishing.
 * No queue, retry or early lease release: at most two admitted operations
 * until the underlying Prisma transaction actually settles. Missing rows
 * remain UNKNOWN. */
export function createContentImageInventoryObserver() {
  let active=0
  return async (db:InventoryDb,ownerId:string,familyId:string,observations:readonly MediaUploadObservation[])=>{
    if(active>=2)return 'busy' as const
    active++
    const task=(async()=>{
      try{
        await recordContentImageInventory(db,ownerId,familyId,observations)
        return 'recorded' as const
      }catch{return 'unavailable' as const}
      finally{active--}
    })()
    // Prisma's transaction timeout may not promptly interrupt a driver
    // blocked on a DB lock. Cap only the caller wait; the admission slot
    // above is still retained until the original transaction settles.
    let timer:ReturnType<typeof setTimeout>|undefined
    try{
      return await Promise.race([task,new Promise<'unavailable'>(resolve=>{
        timer=setTimeout(()=>resolve('unavailable'),1250)
      })])
    }finally{if(timer)clearTimeout(timer)}
  }
}
export const observeContentImageInventory=createContentImageInventoryObserver()