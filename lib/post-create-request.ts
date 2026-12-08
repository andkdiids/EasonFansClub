import { createHash } from 'node:crypto'
import { postCreateRequestHashInput, postIdFromCreateHash } from './post-create-request-shared'

/** An optional browser request key uses the existing Post primary key for the
 * atomic uniqueness claim. Old clients retain Prisma's default identifier. */
export function postIdForCreateRequest(authorId: string, key: string) {
  const material = postCreateRequestHashInput(authorId, key)
  return material ? postIdFromCreateHash(createHash('sha256').update(material).digest('hex')) : null
}
