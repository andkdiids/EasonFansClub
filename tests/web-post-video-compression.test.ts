import assert from 'node:assert/strict'
import {createVideoEncodeTimeout, estimateVideoEncodeBudgetMs, MAX_VIDEO_ENCODE_WINDOW_MS} from '../lib/web-post-video-processor'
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


test('only verified encoding receives a workload budget, with a shared monotonic/worker deadline', () => {
  const hd = {width:1920,height:1080,frameRate:30}
  const high = {width:3840,height:2160,frameRate:60}
  assert.equal(estimateVideoEncodeBudgetMs(hd, 15_000), 90_000)
  assert.equal(estimateVideoEncodeBudgetMs(high, 15_000), MAX_VIDEO_ENCODE_WINDOW_MS)
  assert.equal(estimateVideoEncodeBudgetMs(high, 600_000), MAX_VIDEO_ENCODE_WINDOW_MS)
  assert.throws(() => estimateVideoEncodeBudgetMs({...hd, frameRate:0}, 15_000), /invalid_video_encode_workload/)
  let mono = 1_000, worker = 130_000
  const timeout = createVideoEncodeTimeout(hd, 15_000, () => worker, () => mono)
  assert.equal(timeout(), 90_000)
  mono += 31_000
  assert.equal(timeout(),59_000)
  // Another re-render can use only the remaining budget, not a fresh 90s.
  worker = 12_345
  assert.equal(timeout(),12_345)
  mono += 59_000
  assert.throws(timeout,/video_encode_deadline/)
  const leaseCutoff = createVideoEncodeTimeout(high, 15_000, () => -1, () => mono)
  assert.throws(leaseCutoff,/video_encode_deadline/)
})
