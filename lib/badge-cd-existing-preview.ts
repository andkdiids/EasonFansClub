import { buildPublicMediaUrl,toPublicMediaUrl } from './media-url'
type PreviewSong={id:string;albumId:string;previewUrl:string|null;previewDuration:number;sourceAudioDurationMs:number|null;sourceAudioRevision:string|null}
const safe=(s:string)=>/^[a-zA-Z0-9_-]{1,80}$/.test(s)
/** Only the existing versioned site-generated public preview is reused.
 * Never use sourceAudioPath, an arbitrary URL, or a full-song resolution.
 */
export function existingSiteCdPreview(song:PreviewSong){
  const revision=song.sourceAudioRevision
  if(!revision||!safe(revision)||!safe(song.id)||!safe(song.albumId)||!song.previewUrl||
     !Number.isFinite(song.previewDuration)||song.previewDuration<=0)return null
  const key='music-preview/'+song.albumId+'/'+song.id+'/'+revision+'.mp3'
  if(toPublicMediaUrl(song.previewUrl)!==buildPublicMediaUrl(key)+'?v='+encodeURIComponent(revision))return null
  const durationMs=Math.floor(Math.min(60000,song.previewDuration*1000,song.sourceAudioDurationMs??60000))
  if(durationMs<1)return null
  return {key,revision,durationMs}
}
