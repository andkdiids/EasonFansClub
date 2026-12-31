import type { SessionUser } from './auth'
import { canPlayFullMusic } from './music-playback'
import { prisma } from './prisma'

/** Query only identities of configured sources, never their storage keys. This
 * is a private catalogue hint, not proof an object exists or a playback grant. */
export async function getFullPlaybackSongIds(ids: string[], user?: Pick<SessionUser,'role'|'canPlayFullMusic'> | null) {
  if (!ids.length || !canPlayFullMusic(user)) return new Set<string>()
  const rows = await prisma.musicSong.findMany({
    where: {
      id: {in: [...new Set(ids)]},
      MusicAlbum: {status:'PUBLISHED'},
      AND: [{sourceAudioPath:{not:null}}, {sourceAudioPath:{not:''}}],
    },
    select: {id:true},
  })
  return new Set(rows.map(row=>row.id))
}
