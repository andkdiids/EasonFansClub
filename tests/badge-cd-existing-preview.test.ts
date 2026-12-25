import test from 'node:test'
import assert from 'node:assert/strict'
import { existingSiteCdPreview } from '../lib/badge-cd-existing-preview'
import { buildPublicMediaUrl } from '../lib/media-url'
const fixture={id:'song-id',albumId:'album-id',sourceAudioRevision:'revision-1',sourceAudioDurationMs:180000,previewDuration:60,
 previewUrl:buildPublicMediaUrl('music-preview/album-id/song-id/revision-1.mp3')+'?v=revision-1'}
test('reuse existing generated preview only, never complete audio or arbitrary URL',()=>{
 assert.deepEqual(existingSiteCdPreview(fixture),{key:'music-preview/album-id/song-id/revision-1.mp3',revision:'revision-1',durationMs:60000})
 assert.equal(existingSiteCdPreview({...fixture,previewDuration:30})?.durationMs,30000)
 assert.equal(existingSiteCdPreview({...fixture,sourceAudioDurationMs:21345})?.durationMs,21345)
 assert.equal(existingSiteCdPreview({...fixture,previewUrl:'https://invalid.example/song.mp3'}),null)
 assert.equal(existingSiteCdPreview({...fixture,sourceAudioRevision:'revision-2'}),null)
 assert.equal(existingSiteCdPreview({...fixture,previewUrl:buildPublicMediaUrl('music-sources/album-id/song-id/revision-1.mp3')+'?v=revision-1'}),null)
})
