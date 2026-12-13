import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canCopyCompatibleVideo, DEFAULT_VIDEO_COMPRESSION, getCompressionFilter, getCompressionLimits, parseVideoCompression } from '@/lib/web-post-video-compression'

test('compression profiles preserve defaults and reject unsupported modes', () => {
  assert.deepEqual(parseVideoCompression(DEFAULT_VIDEO_COMPRESSION), DEFAULT_VIDEO_COMPRESSION)
  assert.throws(() => parseVideoCompression({...DEFAULT_VIDEO_COMPRESSION, resolution: 1440}), /invalid_video_compression/)
  assert.throws(() => parseVideoCompression({...DEFAULT_VIDEO_COMPRESSION, quality: 'unsafe'}), /invalid_video_compression/)
  const limits = getCompressionLimits(DEFAULT_VIDEO_COMPRESSION)
  assert.equal(limits.maxLong, 1920)
  assert.equal(limits.maxShort, 1080)
  assert.match(getCompressionFilter(limits, 60), /^fps=30,scale=/)
  assert.doesNotMatch(getCompressionFilter(limits, 24), /^fps=/)
})

test('stream copy is limited to one compatible unrotated H264 picture and an optional LC AAC stream', () => {
  const limits = getCompressionLimits(DEFAULT_VIDEO_COMPRESSION)
  const source = {video: {codec_name: 'h264', profile: 'High', pix_fmt: 'yuv420p', sample_aspect_ratio: '1:1',
    field_order: 'progressive', bit_rate: '2850000'}, audio: {codec_name: 'aac', profile: 'LC', channels: 2, sample_rate: '48000', bit_rate: '129000'},
    measured: {width: 1080, height: 1920, frameRate: 30}, streamCount: 2}
  assert.equal(canCopyCompatibleVideo(source, limits), true)
  assert.equal(canCopyCompatibleVideo({...source, video: {...source.video, bit_rate: '5000000'}}, limits), false)
  assert.equal(canCopyCompatibleVideo({...source, video: {...source.video, side_data_list: [{rotation: 90}]}}, limits), false)
  assert.equal(canCopyCompatibleVideo({...source, measured: {...source.measured, frameRate: 60}}, limits), false)
  assert.equal(canCopyCompatibleVideo({...source, streamCount: 3}, limits), false)
})
