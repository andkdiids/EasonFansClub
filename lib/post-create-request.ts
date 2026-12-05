import { createHash } from 'node:crypto'

/** An optional browser request key uses the existing Post primary key for the
 * atomic uniqueness claim. Old clients retain Prisma's default identifier. */
export function postIdForCreateRequest(authorId: string, key: string) {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key)) return null
  const hash = createHash('sha256').update(JSON.stringify(['ecfc.post.create.v1', authorId, key.toLowerCase()])).digest('hex')
  return 'cp' + hash.slice(0, 23)
}
