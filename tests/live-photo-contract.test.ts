import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { first, jpeg, movie, second } from './fixtures/apple-live-photo-media'

function read(path: string) {
  return readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
}

test('live photo upload is validated on the server, never trusted from the client', () => {
  const service = read('lib/live-photo-service.ts')
  // Real container detection comes from bytes, not from the reported MIME type.
  assert.match(service, /probeLivePhotoUpload\(/, 'server must probe the real container')
  assert.doesNotMatch(service, /body\.type === 'image/, 'client MIME type must not decide the media kind')
  assert.match(service, /LIVE_PHOTO_TOO_LARGE|maxUploadBytes/, 'upload size must be enforced server side')
})

test('transcoding runs as a bounded async task outside the post request', () => {
  const posts = read('app/api/posts/route.ts')
  assert.doesNotMatch(posts, /ffmpeg|runFfmpeg|transcodeAsset/, 'posting must not transcode inline')
  const transcode = read('lib/live-photo-transcode.ts')
  assert.match(transcode, /config\.transcodeConcurrency/, 'concurrency must be capped by config')
  assert.match(transcode, /runFfmpeg\(/, 'ffmpeg must go through the controlled runner')
  assert.doesNotMatch(transcode, /exec\(|execSync\(/, 'no shell string execution allowed')
  assert.match(transcode, /buildTranscodeArgs\(/, 'the transcode command has one definition')
  // The argument list moved to the media-tool module so it can be exercised
  // directly against a real clip; it must still strip GPS and cap the long edge.
  const ffmpeg = read('lib/live-photo-ffmpeg.ts')
  assert.match(ffmpeg, /'-map_metadata', '-1'/, 'GPS metadata must be stripped')
  assert.match(ffmpeg, /gte\(iw,ih\)/, 'portrait clips must be capped on their long edge too')
})

test('unapproved media stays private and is only served through the guarded route', () => {
  const visibility = read('lib/live-photo-access.ts')
  assert.match(visibility, /Post\.moderationStatus === 'APPROVED'/, 'public visibility requires approval')
  assert.match(visibility, /Post\.publicationStatus === 'PUBLISHED'/, 'public visibility requires publication')
  const storage = read('lib/live-photo-storage.ts')
  assert.match(storage, /ACL: 'private'/, 'objects must be uploaded as private')
  const delivery = read('lib/live-photo-delivery.ts')
  assert.match(delivery, /canViewLivePhotoAsset\(/, 'delivery must check ownership and review state')
  assert.match(delivery, /const cacheControl = isPublic/, 'cache policy must branch on visibility')
  assert.match(delivery, /'private, no-store, max-age=0'/, 'unapproved media must not be publicly cached')
})

test('admin configuration exposes the reversible live photo switches with audit', () => {
  const panel = read('app/admin/live-photo/LivePhotoAdminPanel.tsx')
  for (const key of ['enabled', 'keepAudio', 'maxDurationSeconds', 'maxUploadBytes', 'maxVideoEdge', 'maxFps', 'quality', 'transcodeConcurrency']) {
    assert.match(panel, new RegExp(key), `admin must expose ${key}`)
  }
  const route = read('app/api/admin/live-photo/route.ts')
  assert.match(route, /requireRequestAdmin\(request, 'site_config_manage'\)/, 'config changes require permission')
  const store = read('lib/live-photo-config-store.ts')
  assert.match(store, /createAdminActionAudit\(/, 'config changes must be audited')
  const cleanup = read('app/api/admin/live-photo/cleanup/route.ts')
  assert.match(cleanup, /requireRequestAdmin\(request, 'site_config_manage'\)/, 'cleanup requires permission')
  assert.match(cleanup, /LIVE_PHOTO_CLEANUP/, 'cleanup must be audited')
})

test('cleanup never removes media that is still referenced', () => {
  const service = read('lib/live-photo-service.ts')
  assert.match(service, /if \(active\.has\(asset\.id\) \|\| asset\.PostMedia\.length\) continue/, 'referenced or active media is skipped')
  assert.match(service, /draftReferencesAsset\(asset\.id, asset\.ownerId\)/, 'drafts keep their media alive')
  assert.match(service, /const references = await tx\.postMedia\.count/, 'deletion re-checks live references')
  assert.match(service, /await lockComposerOwner\(tx, asset\.ownerId\)[\s\S]*await tx\.postMedia\.count/, 'owner lock precedes formal reference check')
  assert.match(service, /activeLifecycleDraftReferencesMedia\(tx, ownerId, 'live', toLivePhotoMarker\(assetId\)\)/, 'V2 checks exact typed identity')
})

test('legacy clients keep reading the static cover', () => {
  const posts = read('app/api/posts/route.ts')
  // PostMedia.url stays the plain cover URL so old apps can render it as an image.
  assert.match(posts, /type: 'LIVE_PHOTO'/, 'live photo rows are tagged')
  assert.match(posts, /url:/, 'a plain URL must stay available for old clients')
  const markers = read('lib/live-photo-markers.ts')
  assert.match(markers, /toLivePhotoMarker|livePhotoIdFromMarker/, 'marker helpers must stay backward compatible')
})

test('moderation centre receives playback metadata, not only the cover', () => {
  const review = read('app/api/admin/review/route.ts')
  // The review query must not filter to IMAGE only, otherwise live photos vanish.
  assert.doesNotMatch(review, /PostMedia: \{ where: \{ type: 'IMAGE'/, 'review query must not drop live photos')
  assert.match(review, /videoUrl/, 'review must expose the video for review')
  const legacyReview = read('app/api/admin/posts/review/route.ts')
  assert.match(legacyReview, /videoUrl/, 'legacy review endpoint must expose the video too')
  const centre = read('app/admin/review/ReviewCenter.tsx')
  assert.match(centre, /livePhoto|videoUrl/, 'review UI must be able to play the clip')
})

test('guarded delivery refuses with a non-cacheable response', async () => {
  const { deliverLivePhoto } = await import('../lib/live-photo-delivery.ts')
  const response = await deliverLivePhoto(
    new Request('https://ecfc.fans/api/media/live-photo/ab/cover'),
    'ab',
    'cover',
  )
  assert.equal(response.status, 400)
  // These two read paths are opened in middleware and therefore lose its
  // default no-store wrapper; a cached refusal would outlive the approval that
  // is supposed to make the very same URL readable.
  assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0')

  const delivery = read('lib/live-photo-delivery.ts')
  assert.match(delivery, /const refusal = /, 'every refusal path must share the no-store wrapper')
  assert.doesNotMatch(delivery, /NextResponse\.json\(\{ code: '[A-Z_]+', message: '[^']*' \}, \{ status: \d+ \}\)/, 'no refusal may bypass the wrapper')
})

test('the post picker skips the source chooser and distinguishes stills from verified Live Photo pairs', async () => {
  const uploader = read('components/ContentImageUploader.tsx')
  assert.match(uploader, /onChange=\{selectFiles\}/, 'the unified picker keeps its default intent')
  assert.doesNotMatch(uploader, /layer-modal/, 'the old detached pairing dialog must not come back')
  assert.match(uploader, /composerGallery\s*&&\s*!postMediaPicker\s*\?\s*<label[^>]*>添加实况照片/, 'the legacy manual entry is excluded from the post picker')
  assert.match(uploader, /const needsSource\s*=\s*!postMediaPicker\s*&&/, 'the post picker never queues a source-choice interstitial')
  assert.match(uploader, /postMediaPicker && item\.notifyMissingVideo \? \{ staticLiveFallback: true \} : \{\}/)
  assert.match(uploader, /if \(completed\.staticLiveFallback && !staticLiveNoticeShown\.current\) \{\s*staticLiveNoticeShown\.current = true\s*setShowStaticLiveNotice\(true\)/, 'notify only after a fallback still uploads')
  assert.match(uploader, /phase: needsSource \? 'source-choice' : 'queued'/)
  assert.match(uploader, /if\s*\(item\.phase\s*===\s*'queued'\)\s*await uploadItem\(item\)/)
  assert.match(uploader, /withLivePhotoDeadline\(signal => submitLivePhotoAsset\(runItem, signal/)
  assert.match(uploader, /kind: 'image', staticLiveFallback: true,[\s\S]*?url = await uploadStatic\(runItem\)/, 'the original selected still is reused on failure')

  const addFiles = uploader.slice(uploader.indexOf('async function addFiles'))
  const detectAt = addFiles.indexOf('await detectSelectedMedia(')
  const uploadAt = addFiles.indexOf('await uploadItem(item)')
  assert.ok(detectAt >= 0 && uploadAt > detectAt, 'detect original bytes before any upload/compression')
  assert.match(addFiles, /paired\.has\(index\)\s*\|\|\s*item\.kind !== 'video'/, 'paired motion cannot consume a standalone video slot')

  const { detectSelectedMedia } = await import('../lib/live-photo-browser')
  const screenshot = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'Screenshot.jpg', { type: 'image/jpeg' })
  const still = new File([Uint8Array.from(jpeg(first))], 'original.jpg', { type: 'image/jpeg' })
  const matchedVideo = new File([Uint8Array.from(movie(first, false))], 'unrelated-name.mov', { type: 'video/quicktime' })
  const mismatchedVideo = new File([Uint8Array.from(movie(second, false))], 'original.mov', { type: 'video/quicktime' })

  const fallback = await detectSelectedMedia([screenshot, still])
  assert.deepEqual(fallback.items.map(item => [item.kind, item.notifyMissingVideo === true]), [['image', false], ['image', true]])
  assert.equal(fallback.items[1].pairedVideo, undefined)
  const mismatched = await detectSelectedMedia([still, mismatchedVideo])
  assert.equal(mismatched.items[0].kind, 'image', 'matching filenames alone are not proof of pairing')
  assert.equal(mismatched.items[1].kind, 'video')
  const paired = await detectSelectedMedia([still, matchedVideo])
  assert.equal(paired.items[0].kind, 'live-photo')
  assert.equal(paired.items[0].pairedVideo, matchedVideo, 'a content-verified pair retains the original motion file')
  assert.equal(paired.items.filter(item => item.kind === 'image' || item.kind === 'live-photo').length, 1)
})

test('native upload and pairing APIs stay available for the apps', () => {
  const route = read('app/api/media/live-photo/route.ts')
  assert.match(route, /manual/, 'the server keeps accepting a paired cover + video from native clients')
  const browser = read('lib/live-photo-browser.ts')
  assert.match(browser, /uploadLivePhotoMedia/, 'the shared uploader stays reusable by the apps')
  assert.match(browser, /detectSelectedMedia/, 'detection is shared, not inlined in a component')
})

test('a taken-down live photo cannot stay cached forever', () => {
  const delivery = read('lib/live-photo-delivery.ts')
  // `immutable` made a takedown unreachable for anyone who already opened the
  // media; the public branch must stay revalidatable, the private one uncached.
  assert.doesNotMatch(delivery, /immutable/, 'public media must remain revalidatable after a takedown')
  assert.match(delivery, /max-age=86400/, 'a browser must re-check within a day')
  assert.match(delivery, /if-none-match/i, 'revalidation must be answerable with a cheap 304')
  assert.match(delivery, /private, no-store, max-age=0/)
  assert.match(delivery, /asset\.PostMedia\.some/, 'the public flag comes from the access-checked relation')
})

test('the image picker asks for images only, so Android opens the gallery', () => {
  const upload = read('lib/content-image-upload.ts')
  // A MIME + extension list matches no gallery Intent on Android, and the
  // system falls back to the document picker. `image/*` is the one value that
  // every Android and WeChat build maps to the photo picker.
  assert.match(upload, /export const CONTENT_IMAGE_ACCEPT = 'image\/\*'/)
  assert.doesNotMatch(upload, /CONTENT_IMAGE_ACCEPT = \[/, 'the picker must not be built from file extensions')
  // The strict lists stay in place for server-side validation.
  assert.match(upload, /CONTENT_IMAGE_ALLOWED_MIME_TYPES/)

  for (const file of ['components/ContentImageUploader.tsx', 'components/posts/RichTextEditor.tsx']) {
    const source = read(file)
    assert.match(source, /accept=\{CONTENT_IMAGE_ACCEPT\}/, `${file} must use the shared picker value`)
    assert.doesNotMatch(source, /capture=/, `${file} must not force the camera`)
  }
})

test('a failed upload still holds its media slot', () => {
  const uploader = read('components/ContentImageUploader.tsx')
  assert.match(uploader, /const totalCount = existingCount \+ value\.length \+ pendingUploads\.length/)
  assert.match(uploader, /const currentCount = existingCount \+ valueRef\.current\.length \+ pendingUploadsRef\.current\.length/)
  // Counting only in-flight cards is what let a run of failures exceed nine.
  assert.doesNotMatch(uploader, /isBusyPhase\(item\.phase\)\)\.length, 'the counter must not skip failed cards/)
})

test('a failed live photo offers an explicit static fallback and accurate copy', () => {
  const uploader = read('components/ContentImageUploader.tsx')
  assert.match(uploader, /作为普通图片上传/, 'the still image can always be posted on the user’s terms')
  assert.match(uploader, /function uploadAsImage/)
  assert.match(uploader, /LIVE_PHOTO_UPLOAD_MESSAGES/, 'each failure stage needs its own wording')
  const browser = read('lib/live-photo-browser.ts')
  assert.match(browser, /LIVE_PHOTO_FAILURE_MESSAGES/)
  assert.match(browser, /details\?\.errorCode|errorCode/, 'the transcode code must reach the UI')
})

test('upload diagnostics are admin-gated and never carry media', () => {
  const uploader = read('components/ContentImageUploader.tsx')
  assert.match(uploader, /payload\?\.canManage === true/, 'the server decides who may see diagnostics')
  assert.match(uploader, /复制诊断信息/)
  assert.doesNotMatch(uploader, /toDataURL|arrayBuffer\(\)\.then\([^)]*base64/i, 'never copy file content')
  assert.doesNotMatch(uploader, /sourceCoverKey|sourceVideoKey/, 'no internal storage keys in diagnostics')
})

test('the composer explains missing motion only at the affected media card', () => {
  const uploader = read('components/ContentImageUploader.tsx')
  assert.doesNotMatch(uploader, /相册中的实况照片会被自动识别/)
  assert.match(uploader, /item\.phase === 'source-choice' \? <p>\{LIVE_PHOTO_MISSING_VIDEO_NOTICE\}<\/p> : null/, 'no generic notice for ordinary or successfully paired media')
  assert.match(uploader, /补选动态视频/)
  assert.match(uploader, /使用这段视频作为替代/)
  assert.match(uploader, /onClick=\{\(\) => uploadAsImage\(item\)\}/)
  assert.match(uploader, /item\.phase==='source-choice'\?'取消':'删除'/)
})

test('the post detail page reads the same media set as the feed', () => {
  const detail = read('app/posts/[postId]/page.tsx')
  // The root cause of "the photo disappeared on the detail page": a lone
  // 'IMAGE' filter dropped every live photo, and with it the static cover.
  assert.doesNotMatch(detail, /where:\s*\{\s*type:\s*'IMAGE'/)
  assert.doesNotMatch(detail, /type:\s*'IMAGE'\s*as const/)
  assert.match(detail, /POST_MEDIA_VISIBLE_TYPES/, 'the detail page must share the visible-type list')
  assert.match(detail, /toPostMediaDisplayItems\(/, 'media is normalised once, before rendering')
  assert.match(detail, /videoUrl: item\.videoUrl/, 'the carousel needs the clip URL for LIVE playback')
  assert.match(detail, /mediaType: item\.mediaType/)
  const media = read('lib/post-media-core.ts')
  assert.match(media, /mediaType === 'LIVE_PHOTO'/)
  // The still cover must never depend on the clip being playable.
  assert.match(media, /resolve\.cover\(record\.url\) \|\| record\.url/)
})

test('no post-facing query still filters to a single image type', () => {
  for (const file of [
    'lib/post-share-service.ts',
    'lib/share-card-service.ts',
    'lib/recent-activity.ts',
  ]) {
    const source = read(file)
    assert.doesNotMatch(source, /type:\s*'IMAGE'\s*as const/, `${file} must not exclude live photos`)
    assert.match(source, /POST_MEDIA_VISIBLE_TYPES/, `${file} must share the visible-type list`)
  }
  const fishMode = read('components/ForumFishModePostRow.tsx')
  assert.match(fishMode, /item\.type === 'IMAGE' \|\| item\.type === 'LIVE_PHOTO'/, 'fish mode must keep live photos in the grid')
})

test('the LIVE mark is a ring pair, not a camera', () => {
  const badge = read('components/live-photo/LivePhotoBadge.tsx')
  assert.doesNotMatch(badge, /<rect/, 'no camera body')
  assert.doesNotMatch(badge, /M18\.5 10\.2/, 'no camera lens triangle')
  assert.doesNotMatch(badge, /🎥|📹|▶/, 'no emoji or play glyph as the mark')
  const circles = badge.match(/<circle/g) || []
  assert.equal(circles.length, 3, 'dotted outer ring plus two concentric circles')
  assert.match(badge, /strokeDasharray/, 'the outer ring is dotted')
  // A badge inside a card link must not navigate on click.
  assert.match(badge, /event\.preventDefault\(\)/)
  assert.match(badge, /event\.stopPropagation\(\)/)

  const surface = read('components/live-photo/LivePhotoSurface.tsx')
  assert.match(surface, /LivePhotoBadge/, 'one badge implementation for the whole site')
  assert.doesNotMatch(surface, /<rect x="2\.5"/)
})

test('playback stops when it leaves the screen or the page hides', () => {
  const surface = read('components/live-photo/LivePhotoSurface.tsx')
  assert.match(surface, /IntersectionObserver/, 'scrolling a clip out of view must stop it')
  assert.match(surface, /visibilitychange/, 'a backgrounded tab must stop the clip')
  assert.match(surface, /pagehide/)
  assert.match(surface, /activePlayback\?\.stop\(\)/, 'only one clip may play at a time')
  assert.match(surface, /useState\(true\)/, 'sound starts muted')
})

test('diagnostics cover successful uploads and name the real failure class', () => {
  const uploader = read('components/ContentImageUploader.tsx')
  assert.match(uploader, /uploadResourceVerdict/, 'a verdict replaces guessing from video=unknown')
  for (const verdict of [
    'LIVE_PHOTO_READY',
    'DYNAMIC_RESOURCE_UNPARSABLE',
    'DYNAMIC_RESOURCE_PROCESSING_FAILED',
    'NO_DYNAMIC_RESOURCE',
  ]) {
    assert.match(uploader, new RegExp(verdict), `${verdict} must be distinguishable in the report`)
  }
  assert.match(uploader, /function copyAllDiagnostics/, 'finished uploads stay inspectable')
  assert.match(uploader, /void ensureDiagnosticsPermission\(\)/, 'asked for as soon as a file is selected')
  // Presence only: the Apple pairing token itself must never be copied.
  assert.match(uploader, /appleIdentifier\?: boolean/)
  assert.match(uploader, /appleIdentifier: true/)
  assert.doesNotMatch(uploader, /appleIdentifier: item\.appleIdentifier\b/)
})

test('the feed cover still opens the post when it is a live photo', () => {
  const card = read('components/ForumDiscoveryCard.tsx')
  assert.match(card, /onOpen=\{\(\) => onOpen\(post\.id\)\}/, 'the cover must forward the card open action')
  assert.match(card, /onOpen=\{onOpen\}/)
  const surface = read('components/live-photo/LivePhotoSurface.tsx')
  // The image button sits inside the card link, so its own handler has to stop
  // the native navigation before calling the caller's open action.
  assert.match(surface, /event\.preventDefault\(\)\s*\n\s*event\.stopPropagation\(\)/)
})
