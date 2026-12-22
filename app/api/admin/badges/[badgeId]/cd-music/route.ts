import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { existingSiteCdPreview } from '@/lib/badge-cd-existing-preview'
import { currentBadgeCdClip } from '@/lib/badge-cd-clip-record'
import { requireAdmin } from '@/lib/security'
import { parseCdSongBinding, validCdSongRange } from '@/lib/badge-cd-song-binding'

type Context = { params: Promise<{ badgeId: string }> }
const songSelect = { id:true,albumId:true,title:true,artist:true,trackType:true,concertVersion:true,duration:true,sourceAudioDurationMs:true,sourceAudioRevision:true,previewUrl:true,previewDuration:true,
  MusicAlbum:{select:{name:true,status:true}} } as const
function publicSong(song: {id:string;albumId:string;title:string;artist:string;trackType:string|null;concertVersion:string|null;duration:number|null;sourceAudioDurationMs:number|null;sourceAudioRevision:string|null;previewUrl:string|null;previewDuration:number;MusicAlbum:{name:string;status:string}}) {
  const {previewUrl,sourceAudioRevision,...safe}=song
  const preview=existingSiteCdPreview({...song,previewUrl,sourceAudioRevision})
  return {...safe,availableMs:song.MusicAlbum.status==='PUBLISHED'?preview?.durationMs??0:0}
}
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'no-store'}})
async function authorize(request:Request) {
  return requireAdmin('achievement_manage',request)
}
export async function GET(request:Request, {params}:Context) {
  const guard=await authorize(request)
  if(!guard.user) return guard.response
  const {badgeId}=await params
  if(!await prisma.badge.findUnique({where:{id:badgeId},select:{id:true}})) return reply({message:'勋章不存在'},404)
  const term=new URL(request.url).searchParams.get('q')?.trim().slice(0,100)
  if(term) {
    const songs=await prisma.musicSong.findMany({where:{OR:[{title:{contains:term}},{artist:{contains:term}},
      {MusicAlbum:{name:{contains:term}}}]},select:songSelect,orderBy:[{title:'asc'},{albumId:'asc'},{id:'asc'}],take:30})
    return reply({songs:songs.map(publicSong)})
  }
  const binding=await prisma.badgeCdMusic.findUnique({where:{badgeId},include:{song:{select:songSelect}}})
  const clip=await currentBadgeCdClip(badgeId)
  return reply({binding:binding?{...binding,song:publicSong(binding.song)}:null,clip:clip?{revision:clip.revision,durationMs:clip.durationMs,expiresAt:clip.expiresAt}:null,playbackAvailable:false})
}
export async function PUT(request:Request,{params}:Context) {
  const guard=await authorize(request)
  if(!guard.user) return guard.response
  const {badgeId}=await params
  const data=parseCdSongBinding(await request.json().catch(()=>null))
  if(!data) return reply({message:'请选择单曲并配置有效的试听时长（最长60秒）'},400)
  const result=await prisma.$transaction(async tx=>{
    if(!await tx.badge.findUnique({where:{id:badgeId},select:{id:true}})) return null
    const song=await tx.musicSong.findUnique({where:{id:data.songId},select:songSelect})
    const preview=song?existingSiteCdPreview(song):null
    if(!song || !preview || song.MusicAlbum.status!=='PUBLISHED' || !validCdSongRange(data,preview.durationMs,null)) return false
    return tx.badgeCdMusic.upsert({where:{badgeId},create:{badgeId,...data},update:data,include:{song:{select:songSelect}}})
  })
  if(result===null) return reply({message:'勋章不存在'},404)
  if(result===false) return reply({message:'试听片段超出已知歌曲时长，或歌曲时长尚未确认'},400)
  // This stores configuration only. No playback grant, source URL, or clip is created here.
  return reply({binding:{...result,song:publicSong(result.song)},playbackAvailable:false})
}
export async function DELETE(request:Request,{params}:Context) {
  const guard=await authorize(request)
  if(!guard.user) return guard.response
  const {badgeId}=await params
  await prisma.badgeCdMusic.deleteMany({where:{badgeId}})
  return reply({binding:null,playbackAvailable:false})
}
