import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'
import os from 'node:os'

// Wrangler is already a pinned dev dependency and directly carries this YAML parser.
// Resolve it from Wrangler so infra-only test changes do not touch app manifests or trigger deploy.
const wranglerRequire = createRequire(createRequire(import.meta.url).resolve('wrangler'))
const { parse } = wranglerRequire('yaml') as { parse: (source: string) => unknown }
import {
  CODE30_BASELINE,
  CODE30_ROLLBACK_OBJECT_KEY,
  CODE31_BASELINE,
  CODE31_ROLLBACK_OBJECT_KEY,
  RC11_BASELINE,
  RC12_BASELINE,
  APK_DOWNLOAD_TIMEOUT_MS,
  COS_REQUEST_TIMEOUT_MS,
  COS_STS_DURATION_SECONDS,
  COS_STS_MINIMUM_UPLOAD_REMAINING_SECONDS,
  EXPECTED_COS_BUCKET,
  EXPECTED_COS_REGION,
  assertStsCredentialLifetime,
  EXPECTED_OIDC_SUBJECT,
  captureVersionApiBaseline,
  assertObjectAbsent,
  createCosClient,
  createVersionedObjectKey,
  downloadCosObject,
  verifyInternalBetaObject,
  downloadToFile,
  validateCode30VersionApi,
  validateCode31VersionApi,
  validateCosConfig,
  validateIngressManifest,
  validateObjectMetadata,
  validateOidcClaims,
  validateVersionedObjectKey,
  getStsExpiryInfo,
  verifyCosReadOnlyAccess,
  verifyRollbackSourceRange,
  verifyOidcSts,
} from '../scripts/android-rc11-cos-publish.mjs'
import { assertReleaseMainBranch, verifyReleaseMainBranch } from '../scripts/assert-release-main.mjs'
import { CODE32_ROLLBACK_OBJECT_KEY } from '../scripts/android-rc13-release.mjs'
import { assertNativeBearerRollbackResult } from '../scripts/assert-native-bearer-rollback-result.mjs'
import { assertApksignerOutputMatches, parseApksignerOutput } from '../scripts/verify-android-apk-signature.mjs'

const repoRoot = process.cwd()
const read = (file: string) => readFileSync(path.join(repoRoot, file), 'utf8')
const testWorkflowRef = 'andkdiids/EasonFansClub/.github/workflows/publish-android-rc11.yml@refs/heads/main'
const testRun = { runId: '123456789', runAttempt: '2' }
const testWorkflowSha = 'a'.repeat(40)

function responseWithUrl(url: string, status: number, headers: Record<string, string>, body: Buffer) {
  const response = new Response(Uint8Array.from(body).buffer, { status, headers })
  Object.defineProperty(response, 'url', { value: url })
  return response
}

test('RC11 and code30 SHA, size, package, version, and signing baselines are fixed', () => {
  assert.deepEqual(RC11_BASELINE, {
    applicationId: 'fans.ecfc.app',
    versionCode: 31,
    versionName: '1.0.0-beta.21',
    size: 183802143,
    sha256: '9E620936CCBA72ACF81D811AA907800AD142873885D9E63C335E3465D39ADD6C',
    signerSha256: '12954323F60A594D2AB69DCB93112E8EB0A63344B11C03DAB5FCCA51A3FCD52B',
  })
  assert.deepEqual(CODE30_BASELINE, {
    applicationId: 'fans.ecfc.app',
    versionCode: 30,
    versionName: '1.0.0-beta.21',
    size: 184246197,
    sha256: 'D2CA0817E23431EFAB87E992BA544C4B213981E3E8651D67AF49324B440FC967',
    signerSha256: '12954323F60A594D2AB69DCB93112E8EB0A63344B11C03DAB5FCCA51A3FCD52B',
  })
})



test('RC12 baseline is code32 with the same package and signing certificate', () => {
  assert.deepEqual(RC12_BASELINE, {
    applicationId: 'fans.ecfc.app',
    versionCode: 32,
    versionName: '1.0.0-beta.21',
    size: 180263015,
    sha256: '50726672C4137610122DDFFC8650D3073D72B0F9E89CD0738B7CFDF85CA13271',
    signerSha256: RC11_BASELINE.signerSha256,
  })
  assert.equal(CODE31_BASELINE.sha256, RC11_BASELINE.sha256)
  assert.equal(CODE31_BASELINE.size, RC11_BASELINE.size)
  assert.equal(CODE31_BASELINE.versionCode, 31)
})

test('the code31 Version API baseline matches the current RC11 release', () => {
  const baseline = {
    platform: 'android',
    versionName: CODE31_BASELINE.versionName,
    versionCode: CODE31_BASELINE.versionCode,
    size: CODE31_BASELINE.size,
    apkSha256: CODE31_BASELINE.sha256.toLowerCase(),
    minimumVersionCode: 19,
    forceUpdate: false,
    downloadUrl: 'https://ecfc.fans/api/app/download/android',
    releaseNotes: ['a', 'b', 'c', 'd', 'e', 'f'],
    publishedAt: '2026-11-03T00:00:00Z',
  }
  assert.equal(validateCode31VersionApi(baseline), baseline)
  assert.throws(() => validateCode31VersionApi({ ...baseline, versionCode: 30 }), /PRODUCTION_VERSION_API_NOT_EXPECTED_CODE31/)
})

test('staging captures the expected current Version API baseline read-only before the new upload', async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ecfc-version-baseline-test-'))
  t.after(async () => rm(tempDir, { recursive: true, force: true }))
  const baseline = {
    platform: 'android',
    versionName: CODE31_BASELINE.versionName,
    versionCode: CODE31_BASELINE.versionCode,
    size: CODE31_BASELINE.size,
    apkSha256: CODE31_BASELINE.sha256.toLowerCase(),
    minimumVersionCode: 19,
    forceUpdate: false,
    downloadUrl: 'https://ecfc.fans/api/app/download/android',
    releaseNotes: ['a', 'b', 'c', 'd', 'e', 'f'],
    publishedAt: '2026-11-03T00:00:00Z',
  }
  let requestUrl = ''
  let rangeRequestUrl = ''
  const result = await captureVersionApiBaseline({
    candidate: 'rc12',
    env: { RUNNER_TEMP: tempDir },
    fetchImpl: async (input, init) => {
      const url = String(input)
      if (url === 'https://ecfc.fans/api/app/version?platform=android') {
        requestUrl = url
        assert.equal(init?.redirect, 'error')
        return new Response(JSON.stringify(baseline), { status: 200 })
      }
      rangeRequestUrl = url
      assert.equal((init?.headers as Record<string, string>)?.Range, 'bytes=0-0')
      const response = new Response(new Uint8Array([1]), {
        status: 206,
        headers: { 'content-range': `bytes 0-0/${CODE31_BASELINE.size}` },
      })
      Object.defineProperty(response, 'url', { value: url })
      return response
    },
  })
  assert.equal(requestUrl, 'https://ecfc.fans/api/app/version?platform=android')
  assert.equal(rangeRequestUrl, `https://media.ecfc.fans/media/${CODE31_ROLLBACK_OBJECT_KEY}`)
  assert.deepEqual(result.body, baseline)
  assert.equal(result.rollbackSource.key, CODE31_ROLLBACK_OBJECT_KEY)
  assert.equal(JSON.parse(await readFile(result.baselinePath, 'utf8')).versionCode, 31)
  await assert.rejects(() => captureVersionApiBaseline({
    candidate: 'rc12',
    env: { RUNNER_TEMP: tempDir },
    fetchImpl: async () => new Response(JSON.stringify({ ...baseline, versionCode: 30 }), { status: 200 }),
  }), /PRODUCTION_VERSION_API_NOT_EXPECTED_CODE31/)
  await assert.rejects(() => captureVersionApiBaseline({
    candidate: 'rc12',
    env: { RUNNER_TEMP: tempDir },
    fetchImpl: async (input) => String(input).includes('/api/app/version?')
      ? new Response(JSON.stringify(baseline), { status: 200 })
      : new Response(null, { status: 404 }),
  }), /CODE31_ROLLBACK_SOURCE_UNAVAILABLE/)
})

test('RC12 ingress manifest and unique COS objects bind code32 to this main workflow run', () => {
  const manifest = {
    release_candidate: 'rc12',
    source_file: 'ECFC-1.0.0-beta.21-release-RC12-code32.apk',
    source_sha256: RC12_BASELINE.sha256,
    sha256: RC12_BASELINE.sha256,
    size: RC12_BASELINE.size,
    application_id: RC12_BASELINE.applicationId,
    version_code: RC12_BASELINE.versionCode,
    version_name: RC12_BASELINE.versionName,
    signer_sha256: RC12_BASELINE.signerSha256,
    run_id: testRun.runId,
    run_attempt: testRun.runAttempt,
    ref: 'refs/heads/main',
    workflow_ref: testWorkflowRef,
    workflow_sha: testWorkflowSha,
  }
  const context = { ...testRun, ref: 'refs/heads/main', workflowRef: testWorkflowRef, workflowSha: testWorkflowSha }
  assert.equal(validateIngressManifest(manifest, { ...context, candidate: 'rc12' }), manifest)
  assert.throws(() => validateIngressManifest({ ...manifest, release_candidate: 'rc11' }, { ...context, candidate: 'rc12' }), /RC12_INGRESS_PROVENANCE_INVALID/)
  const release = createVersionedObjectKey('rc12', { ...testRun, date: new Date('2026-11-03T12:00:00Z') })
  assert.match(release, /release-beta21-rc12-20261103-120000-run123456789-attempt2\.apk$/)
  assert.equal(validateVersionedObjectKey(release, 'rc12', testRun), release)
  assert.equal(CODE31_ROLLBACK_OBJECT_KEY, 'android/releases/ECFC-1.0.0-beta.21-release-beta21-rc11-20261102-205722-run41523510243-attempt1.apk')
  assert.throws(() => createVersionedObjectKey('code31-backup' as 'rc11', testRun), /COS_OBJECT_KIND_INVALID/)
})

test('RC11 signer verifier-only changes do not trigger the default production deployment', () => {
  const deployWorkflowText = read('.github/workflows/deploy.yml')
  const pushTrigger = deployWorkflowText.match(/on:\s*\n\s*push:\s*\n([\s\S]*?)\n\s*workflow_dispatch:/)?.[1]
  assert.ok(pushTrigger)
  assert.match(pushTrigger, /paths-ignore:/)
  assert.match(pushTrigger, /'scripts\/verify-android-apk-signature\.mjs'/)
  assert.match(pushTrigger, /'scripts\/verify-android-apk-signature\.d\.mts'/)
})

const expectedSignerSha256 = '12954323F60A594D2AB69DCB93112E8EB0A63344B11C03DAB5FCCA51A3FCD52B'

function apksignerOutput({ signerCount = 1, fingerprints = [expectedSignerSha256] }: { signerCount?: number; fingerprints?: string[] } = {}) {
  return [
    'Verifies',
    'Verified using v2 scheme (APK Signature Scheme v2): true',
    `Number of signers: ${signerCount}`,
    ...fingerprints.map((fingerprint, index) => `Signer #${index + 1} certificate SHA-256 digest: ${fingerprint}`),
  ].join('\n')
}

test('apksigner parser accepts standard compact and colon-separated SHA-256 output', () => {
  assert.deepEqual(parseApksignerOutput(apksignerOutput()), { signerCount: 1, sha256: expectedSignerSha256 })
  const colonSeparated = expectedSignerSha256.match(/.{2}/g)!.join(':').toLowerCase()
  assert.equal(parseApksignerOutput(apksignerOutput({ fingerprints: [colonSeparated] })).sha256, expectedSignerSha256)
})

test('apksigner parser tolerates CRLF and surrounding whitespace without weakening digest validation', () => {
  const output = apksignerOutput({ fingerprints: [`  ${expectedSignerSha256.match(/.{2}/g)!.join(':')}  `] })
    .replace(/\n/g, '\r\n')
  assert.equal(assertApksignerOutputMatches(output, expectedSignerSha256).sha256, expectedSignerSha256)
  assert.throws(() => parseApksignerOutput(apksignerOutput({ fingerprints: ['not-a-fingerprint'] })), /SIGNER_PARSE_FAILED/)
  assert.throws(() => parseApksignerOutput(apksignerOutput({ fingerprints: [expectedSignerSha256.slice(1)] })), /SIGNER_PARSE_FAILED/)
  assert.throws(() => parseApksignerOutput(apksignerOutput({ fingerprints: [`${expectedSignerSha256}A`] })), /SIGNER_PARSE_FAILED/)
})

test('apksigner parser distinguishes missing output, multiple signers, and a valid different signer', () => {
  assert.throws(() => parseApksignerOutput(''), /SIGNER_PARSE_FAILED/)
  assert.throws(() => parseApksignerOutput('Number of signers: 1'), /SIGNER_PARSE_FAILED/)
  assert.throws(() => parseApksignerOutput(apksignerOutput({ signerCount: 2, fingerprints: [expectedSignerSha256, 'A'.repeat(64)] })), /SIGNER_COUNT_INVALID/)
  assert.throws(() => assertApksignerOutputMatches(apksignerOutput({ fingerprints: ['A'.repeat(64)] }), expectedSignerSha256), /SIGNER_MISMATCH/)
})

test('the code30 API baseline must match the known public rollback release', () => {
  const baseline = {
    platform: 'android',
    versionName: CODE30_BASELINE.versionName,
    versionCode: CODE30_BASELINE.versionCode,
    size: CODE30_BASELINE.size,
    apkSha256: CODE30_BASELINE.sha256.toLowerCase(),
    minimumVersionCode: 19,
    forceUpdate: false,
    downloadUrl: 'https://ecfc.fans/api/app/download/android',
    releaseNotes: ['a', 'b', 'c', 'd', 'e', 'f'],
    publishedAt: '2026-11-01T00:00:00Z',
  }
  assert.equal(validateCode30VersionApi(baseline), baseline)
  assert.throws(() => validateCode30VersionApi({ ...baseline, versionCode: 31 }), /PRODUCTION_VERSION_API_NOT_EXPECTED_CODE30/)
  assert.throws(() => validateCode30VersionApi({ ...baseline, downloadUrl: 'https://attacker.invalid/apk' }), /PRODUCTION_VERSION_API_NOT_EXPECTED_CODE30/)
})

test('ingress artifact provenance binds exact bytes to this main-branch workflow run', () => {
  const manifest = {
    release_candidate: 'rc11',
    source_file: 'ECFC-1.0.0-beta.21-release-RC11-20261102-152136.apk',
    source_sha256: RC11_BASELINE.sha256,
    sha256: RC11_BASELINE.sha256,
    size: RC11_BASELINE.size,
    application_id: RC11_BASELINE.applicationId,
    version_code: RC11_BASELINE.versionCode,
    version_name: RC11_BASELINE.versionName,
    signer_sha256: RC11_BASELINE.signerSha256,
    run_id: testRun.runId,
    run_attempt: testRun.runAttempt,
    ref: 'refs/heads/main',
    workflow_ref: testWorkflowRef,
    workflow_sha: testWorkflowSha,
  }
  const context = { ...testRun, ref: 'refs/heads/main', workflowRef: testWorkflowRef, workflowSha: testWorkflowSha }
  assert.equal(validateIngressManifest(manifest, context), manifest)
  assert.throws(() => validateIngressManifest({ ...manifest, sha256: 'B'.repeat(64) }, context), /RC11_INGRESS_SHA256_MISMATCH/)
  assert.throws(() => validateIngressManifest({ ...manifest, source_sha256: 'B'.repeat(64) }, context), /RC11_INGRESS_SOURCE_SHA256_MISMATCH/)
  assert.throws(() => validateIngressManifest(manifest, { ...context, runId: 'other-run' }), /RC11_INGRESS_PROVENANCE_INVALID/)
  assert.throws(() => validateIngressManifest(manifest, { ...context, ref: 'refs/heads/feature' }), /RC11_INGRESS_PROVENANCE_INVALID/)
})

test('new release object keys are unique; existing code30 and code31 rollback sources are fixed and immutable', () => {
  const date = new Date('2026-11-02T15:21:36.000Z')
  const release = createVersionedObjectKey('rc11', { ...testRun, date })
  assert.match(release, /release-beta21-rc11-20261102-152136-run123456789-attempt2\.apk$/)
  assert.notEqual(release, createVersionedObjectKey('rc11', { runId: '123456789', runAttempt: '3', date }))
  assert.equal(validateVersionedObjectKey(release, 'rc11', testRun), release)
  assert.equal(CODE30_ROLLBACK_OBJECT_KEY, 'android/releases/ECFC-1.0.0-beta.21-code30-backup-20261102-205634-run41523510243-attempt1.apk')
  assert.equal(CODE31_ROLLBACK_OBJECT_KEY, 'android/releases/ECFC-1.0.0-beta.21-release-beta21-rc11-20261102-205722-run41523510243-attempt1.apk')
  assert.throws(() => createVersionedObjectKey('code30-backup' as 'rc11', { ...testRun, date }), /COS_OBJECT_KIND_INVALID/)
  assert.throws(() => validateVersionedObjectKey(release, 'rc11', { runId: '123456789', runAttempt: '1' }), /COS_OBJECT_KEY_RUN_MISMATCH/)
})

test('RC12 publication pins code32 and reuses the original immutable code31 rollback source', () => {
  const stageText = read('.github/workflows/publish-android-rc11.yml')
  const stage = parse(stageText) as {
    concurrency: { group: string; 'cancel-in-progress': boolean }
    on: { workflow_dispatch: { inputs: Record<string, { default?: string; options?: string[] }> } }
    jobs: Record<string, { 'runs-on'?: unknown; environment?: { name?: string } | string; steps: Array<{ name?: string; if?: string; run?: string; env?: Record<string, string> }> }>
  }
  assert.deepEqual(stage.on.workflow_dispatch.inputs.release_candidate.options, ['rc11', 'rc12', 'rc13', 'rc14', 'beta22', 'beta23', 'internal-beta'])
  assert.equal(stage.on.workflow_dispatch.inputs.release_candidate.default, 'rc11')
  assert.equal(stage.concurrency.group, 'production-deploy')
  assert.equal(stage.concurrency['cancel-in-progress'], false)
  const cos = stage.jobs.cos
  assert.equal(typeof cos.environment === 'object' ? cos.environment?.name : cos.environment, 'Production')
  const backupStep = cos.steps.find((step) => step.name?.toLowerCase().includes('backup'))
  assert.equal(backupStep, undefined)
  const baselineIndex = cos.steps.findIndex((step) => step.name?.includes('Capture the current Android Version API baseline'))
  const uploadIndex = cos.steps.findIndex((step) => step.name?.includes('Upload the immutable RC12 candidate'))
  assert.ok(baselineIndex >= 0 && uploadIndex > baselineIndex)
  assert.match(cos.steps[uploadIndex].if ?? '', /release_candidate == 'rc12'/)
  assert.match(cos.steps[uploadIndex].run ?? '', /publish-rc12/)
  for (const [key, variable] of [
    ['TENCENT_CAM_OIDC_AUDIENCE', 'TENCENT_CAM_OIDC_AUDIENCE'],
    ['TENCENT_EXPECTED_OIDC_SUBJECT', 'TENCENT_EXPECTED_OIDC_SUBJECT'],
    ['TENCENT_CAM_PROVIDER_ID', 'TENCENT_CAM_PROVIDER_ID'],
    ['TENCENT_CAM_ROLE_ARN', 'TENCENT_CAM_ROLE_ARN'],
    ['TENCENT_STS_REGION', 'TENCENT_STS_REGION'],
    ['TENCENT_COS_BUCKET', 'TENCENT_COS_BUCKET'],
    ['TENCENT_COS_REGION', 'TENCENT_COS_REGION'],
  ]) assert.match(cos.steps[uploadIndex].env?.[key] ?? '', new RegExp(`vars\\.${variable}`))
  assert.match(stageText, /50726672C4137610122DDFFC8650D3073D72B0F9E89CD0738B7CFDF85CA13271/)
  assert.match(stageText, /180263015/)
  assert.doesNotMatch(stageText, /backup-code30|backup-code31|CODE30_BACKUP_OBJECT_KEY|CODE31_BACKUP_OBJECT_KEY/)
  assert.doesNotMatch(stageText, /PLACEHOLDER|__[A-Z0-9_]+__/)

  const configureText = read('.github/workflows/configure-android-version.yml')
  assert.match(configureText, /RELEASE_CANDIDATE.*rc12/)
  assert.match(configureText, /CODE31_ROLLBACK_OBJECT_KEY/)
  assert.doesNotMatch(configureText, /code(?:30|31)_backup_object_key|CODE(?:30|31)_BACKUP_OBJECT_KEY|CODE31_BACKUP_REQUIRED/)
  assert.match(configureText, /RC12_RELEASE_BASELINE_MISMATCH/)
  assert.match(configureText, /PRODUCTION_VERSION_API_CODE32=VERIFIED/)
  assert.match(configureText, /LIVE_DOWNLOAD_SIGNATURE_MATCH_CODE32=YES/)
  assert.match(configureText, /VERSION_API_BASELINE_CHANGED/)
  assert.doesNotMatch(configureText, /DATABASE_URL|prisma migrate|migration deploy/i)

  const rollbackText = read('.github/workflows/rollback-android-version-to-code31.yml')
  const rollback = parse(rollbackText) as {
    concurrency: { group: string; 'cancel-in-progress': boolean }
    jobs: Record<string, { environment?: { name?: string } | string }>
  }
  assert.equal(rollback.concurrency.group, 'production-deploy')
  assert.equal(rollback.concurrency['cancel-in-progress'], false)
  assert.equal(typeof rollback.jobs.rollback.environment === 'object' ? rollback.jobs.rollback.environment?.name : rollback.jobs.rollback.environment, 'Production')
  assert.match(rollbackText, /ANDROID_RELEASE_OPERATION=rollback-code31/)
  assert.match(rollbackText, /CODE31_ROLLBACK_OBJECT_KEY/)
  assert.doesNotMatch(rollbackText, /code31_backup_object_key|CODE31_BACKUP_OBJECT_KEY/)
  assert.match(rollbackText, /50726672C4137610122DDFFC8650D3073D72B0F9E89CD0738B7CFDF85CA13271/)
  assert.match(rollbackText, /9E620936CCBA72ACF81D811AA907800AD142873885D9E63C335E3465D39ADD6C/)
  assert.match(rollbackText, /VERSION_API_CODE31_RESTORED=VERIFIED/)
  assert.doesNotMatch(rollbackText, /DATABASE_URL|prisma migrate|migration deploy/i)
})
test('COS trust settings require explicit configured identifiers and never use a static key', () => {
  const env = {
    TENCENT_CAM_OIDC_AUDIENCE: 'configured-test-audience',
    TENCENT_EXPECTED_OIDC_SUBJECT: EXPECTED_OIDC_SUBJECT,
    TENCENT_CAM_PROVIDER_ID: 'configured-test-provider',
    TENCENT_CAM_ROLE_ARN: 'qcs::cam::uin/123456789:roleName/test-role',
    TENCENT_STS_REGION: 'ap-guangzhou',
    TENCENT_COS_BUCKET: 'ecfc-1306412725',
    TENCENT_COS_REGION: 'ap-guangzhou',
  }
  assert.equal(validateCosConfig(env), env)
  assert.equal(EXPECTED_COS_BUCKET, 'ecfc-1306412725')
  assert.equal(EXPECTED_COS_REGION, 'ap-guangzhou')
  assert.match(EXPECTED_OIDC_SUBJECT, /workflow_ref:andkdiids\/EasonFansClub\/\.github\/workflows\/publish-android-rc11\.yml@refs\/heads\/main$/)
  assert.throws(() => validateCosConfig({ ...env, TENCENT_CAM_OIDC_AUDIENCE: '' }), /COS_OIDC_CONFIG_MISSING/)
  assert.throws(() => validateCosConfig({ ...env, TENCENT_CAM_ROLE_ARN: 'not-an-arn' }), /COS_OIDC_ROLE_ARN_INVALID/)
  assert.throws(() => validateCosConfig({ ...env, TENCENT_EXPECTED_OIDC_SUBJECT: 'repo:andkdiids/EasonFansClub:environment:Production' }), /COS_OIDC_SUBJECT_NOT_WORKFLOW_PINNED/)
  assert.throws(() => validateCosConfig({ ...env, TENCENT_COS_BUCKET: 'other-1306412725' }), /COS_RELEASE_TARGET_MISMATCH/)
  assert.throws(() => validateCosConfig({ ...env, TENCENT_COS_REGION: 'ap-shanghai' }), /COS_RELEASE_TARGET_MISMATCH/)
})

test('OIDC claim simulation accepts only the exact issuer, audience, subject, Production environment, main run, and workflow', () => {
  const claims = {
    iss: 'https://token.actions.githubusercontent.com',
    aud: ['configured-test-audience'],
    sub: EXPECTED_OIDC_SUBJECT,
    environment: 'Production',
    repository: 'andkdiids/EasonFansClub',
    ref: 'refs/heads/main',
    event_name: 'workflow_dispatch',
    workflow_ref: testWorkflowRef,
  }
  const trusted = {
    audience: 'configured-test-audience',
    expectedSubject: claims.sub,
    workflowRef: testWorkflowRef,
  }
  assert.equal(validateOidcClaims(claims, trusted), true)
  for (const [key, value] of [
    ['iss', 'https://untrusted.invalid'],
    ['aud', ['other-audience']],
    ['sub', 'repo:andkdiids/EasonFansClub:ref:refs/heads/main'],
    ['environment', 'Development'],
    ['repository', 'untrusted/repository'],
    ['ref', 'refs/heads/feature'],
    ['event_name', 'pull_request'],
    ['workflow_ref', 'andkdiids/EasonFansClub/.github/workflows/other.yml@refs/heads/main'],
  ] as const) {
    assert.throws(() => validateOidcClaims({ ...claims, [key]: value }, trusted), /GITHUB_OIDC_TRUST_BOUNDARY_MISMATCH/)
  }
})

test('COS metadata readback requires exact size, MIME type, immutable cache policy, and SHA metadata', () => {
  const result = {
    statusCode: 200,
    headers: {
      'Content-Length': String(RC11_BASELINE.size),
      'Content-Type': 'application/vnd.android.package-archive',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'x-cos-meta-sha256': RC11_BASELINE.sha256.toLowerCase(),
    },
  }
  assert.equal(validateObjectMetadata(result, RC11_BASELINE), true)
  assert.throws(() => validateObjectMetadata({ ...result, headers: { ...result.headers, 'content-length': '1' } }, RC11_BASELINE), /COS_OBJECT_METADATA_MISMATCH/)
  assert.throws(() => validateObjectMetadata({ ...result, headers: { ...result.headers, 'cache-control': 'no-cache' } }, RC11_BASELINE), /COS_OBJECT_METADATA_MISMATCH/)
})

test('COS object preflight permits only a verified 404 and rejects existing or unknown state', async () => {
  await assertObjectAbsent({ headObject: async () => ({ statusCode: 404 }) }, 'bucket', 'region', 'key')
  await assert.rejects(() => assertObjectAbsent({ headObject: async () => ({ statusCode: 200 }) }, 'bucket', 'region', 'key'), /COS_OBJECT_KEY_ALREADY_EXISTS/)
  await assert.rejects(() => assertObjectAbsent({ headObject: async () => ({ statusCode: 403 }) }, 'bucket', 'region', 'key'), /COS_OBJECT_EXISTENCE_UNVERIFIED/)
  await assert.rejects(() => assertObjectAbsent({ headObject: async () => { throw new Error('network') } }, 'bucket', 'region', 'key'), /COS_OBJECT_EXISTENCE_UNVERIFIED/)
})

test('COS requests and APK downloads have bounded timeouts that fit inside the staging job', () => {
  assert.equal(APK_DOWNLOAD_TIMEOUT_MS, 20 * 60 * 1000)
  assert.equal(COS_REQUEST_TIMEOUT_MS, 10 * 60 * 1000)
  assert.ok(2 * APK_DOWNLOAD_TIMEOUT_MS + 3 * COS_REQUEST_TIMEOUT_MS + 120_000 < 90 * 60 * 1000)

  let clientOptions: Record<string, unknown> | undefined
  class FakeCos {
    constructor(options: Record<string, unknown>) {
      clientOptions = options
    }
  }
  createCosClient({ SecretId: 'test-id', SecretKey: 'test-key', SecurityToken: 'test-session' }, FakeCos)
  assert.equal(clientOptions?.Timeout, COS_REQUEST_TIMEOUT_MS)
  assert.equal(clientOptions?.Protocol, 'https:')
  assert.equal(clientOptions?.SecretId, 'test-id')
  assert.equal(clientOptions?.SecretKey, 'test-key')
  assert.equal(clientOptions?.SecurityToken, 'test-session')
})

test('COS SDK 3.0.0 sends and signs Range and attaches STS credentials on GetObject', async () => {
  const observed: Array<{ range?: string; authorization?: string; securityToken?: string }> = []
  const server = createServer((request, response) => {
    observed.push({
      range: request.headers.range,
      authorization: request.headers.authorization,
      securityToken: request.headers['x-cos-security-token'] as string | undefined,
    })
    response.writeHead(206, {
      'Content-Length': '1',
      'Content-Range': 'bytes 0-0/100',
      ETag: '"fixture"',
    })
    response.end(Buffer.from([0]))
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const COS = createRequire(import.meta.url)('cos-nodejs-sdk-v5') as new (options: Record<string, unknown>) => {
      getObject(options: Record<string, unknown>, callback: (error: Error | null, data?: { statusCode?: number; Body?: Buffer }) => void): void
    }
    const cos = new COS({
      SecretId: 'AKIDTEST01234567890123456789012345',
      SecretKey: 'unit-test-secret-key',
      SecurityToken: 'unit-test-session-token',
      Protocol: 'http:',
      Ip: `127.0.0.1:${address.port}`,
      Timeout: 5_000,
      FollowRedirect: false,
    })
    const result = await new Promise<{ statusCode?: number; Body?: Buffer }>((resolve, reject) => {
      cos.getObject({
        Bucket: 'ecfc-1306412725',
        Region: 'ap-guangzhou',
        Key: 'fixture.apk',
        Headers: { Range: 'bytes=0-0' },
      }, (error, data) => error ? reject(error) : resolve(data ?? {}))
    })
    assert.equal(result.statusCode, 206)
    assert.equal(result.Body?.length, 1)
    assert.equal(observed.length, 1)
    assert.equal(observed[0].range, 'bytes=0-0')
    assert.equal(observed[0].securityToken, 'unit-test-session-token')
    const signedHeaders = observed[0].authorization?.match(/q-header-list=([^&]*)/)?.[1] ?? ''
    assert.match(decodeURIComponent(signedHeaders).toLowerCase(), /(?:^|;)range(?:;|$)/)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('APK downloader records safe stage progress and verifies bytes', async () => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'ecfc-download-stage-test-'))
  const apkPath = path.join(temporaryDirectory, 'fixture.apk')
  const bytes = new TextEncoder().encode('small signed apk fixture')
  const expectedSha256 = createHash('sha256').update(bytes).digest('hex').toUpperCase()
  const logLines: string[] = []
  let requestSignal: AbortSignal | null | undefined
  const response = {
    ok: true,
    status: 200,
    url: 'https://cdn.example.test/apk',
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes)
        controller.close()
      },
    }),
  } as Response

  try {
    const downloaded = await downloadToFile('https://cdn.example.test/apk?token=must-not-appear-in-logs', apkPath, {
      fetchImpl: async (_input, init) => {
        requestSignal = init?.signal
        return response
      },
      expectedSize: bytes.length,
      expectedSha256,
      stage: 'TEST_APK_DOWNLOAD',
      logImpl: (line) => logLines.push(line),
    })

    assert.equal(requestSignal instanceof AbortSignal, true)
    assert.equal(requestSignal?.aborted, false)
    assert.equal(downloaded.size, bytes.length)
    assert.equal(downloaded.sha256, expectedSha256)
    assert.deepEqual(await readFile(apkPath), Buffer.from(bytes))
    assert.ok(logLines.some((line) => line.startsWith('RELEASE_PROGRESS=TEST_APK_DOWNLOAD_START')))
    assert.ok(logLines.some((line) => line.startsWith('RELEASE_PROGRESS=TEST_APK_DOWNLOAD_RESPONSE status=200')))
    assert.ok(logLines.some((line) => line.startsWith('RELEASE_PROGRESS=TEST_APK_DOWNLOAD_COMPLETE')))
    assert.doesNotMatch(logLines.join('\n'), /cdn\.example|token=|must-not-appear/)
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true })
  }
})

test('production branch checks fail closed for unprotected, moved, or non-main revisions', () => {
  const branch = { name: 'main', protected: true, commit: { sha: testWorkflowSha } }
  assert.deepEqual(assertReleaseMainBranch({ branch, expectedSha: testWorkflowSha, ref: 'refs/heads/main' }), {
    protected: true,
    sha: testWorkflowSha,
  })
  assert.throws(() => assertReleaseMainBranch({ branch: { ...branch, protected: false }, expectedSha: testWorkflowSha, ref: 'refs/heads/main' }), /MAIN_BRANCH_PROTECTION_REQUIRED/)
  assert.throws(() => assertReleaseMainBranch({ branch, expectedSha: 'b'.repeat(40), ref: 'refs/heads/main' }), /MAIN_BRANCH_MOVED_OR_SHA_INVALID/)
  assert.throws(() => assertReleaseMainBranch({ branch, expectedSha: testWorkflowSha, ref: 'refs/heads/feature' }), /RELEASE_WORKFLOW_REQUIRES_MAIN/)
})

test('workflow simulation binds ingress, no-old-APK-upload, Production, OIDC least privilege, and concurrency', () => {
  const workflowText = read('.github/workflows/publish-android-rc11.yml')
  const workflow = parse(workflowText) as {
    concurrency: { group: string; 'cancel-in-progress': boolean }
    jobs: Record<string, { needs?: string | string[]; 'runs-on'?: unknown; environment?: { name?: string } | string; permissions?: Record<string, string>; steps: Array<Record<string, unknown>> }>
  }
  const ingress = workflow.jobs.ingress
  const cos = workflow.jobs.cos
  assert.equal(workflow.concurrency.group, 'production-deploy')
  assert.equal(workflow.concurrency['cancel-in-progress'], false)
  assert.equal(typeof ingress.environment === 'object' ? ingress.environment.name : ingress.environment, 'Production')
  assert.equal(cos.environment && typeof cos.environment === 'object' ? cos.environment.name : cos.environment, 'Production')
  assert.deepEqual(cos.needs, 'ingress')
  assert.equal(cos['runs-on'], "${{ inputs.release_candidate == 'beta23' && fromJSON('[\"self-hosted\",\"Windows\",\"X64\",\"rc11-artifact-ingress\"]') || 'ubuntu-22.04' }}")
  const ingressSource = ingress.steps.find((step) => String(step.name).includes('Package the reviewed Beta23 COS publisher'))
  const ingressSourceUpload = ingress.steps.findIndex((step) => String(step.name).includes('Store the verified bytes as a same-run'))
  assert.equal(ingressSource?.if, "inputs.release_candidate == 'beta23'")
  assert.equal(ingressSource?.shell, 'powershell')
  assert.equal((ingressSource?.env as Record<string, unknown> | undefined)?.PSExecutionPolicyPreference, 'RemoteSigned')
  assert.match(String(ingressSource?.run), /android-beta23-release\.json/)
  assert.match(String(ingressSource?.run), /Compress-Archive/)
  assert.ok(ingress.steps.indexOf(ingressSource!) >= 0 && ingress.steps.indexOf(ingressSource!) < ingressSourceUpload)
  const beta23SourceUpload = ingress.steps.find((step) => String(step.name).includes('Store the Beta23 publisher manifest'))
  assert.equal(beta23SourceUpload?.if, "inputs.release_candidate == 'beta23'")
  assert.match(String((beta23SourceUpload?.with as Record<string, unknown> | undefined)?.name), /android-beta23-publisher-source-/)
  assert.match(String((beta23SourceUpload?.with as Record<string, unknown> | undefined)?.path), /cos-source\.zip/)
  assert.match(String((beta23SourceUpload?.with as Record<string, unknown> | undefined)?.path), /manifest\.json/)
  const cosCheckout = cos.steps.find((step) => String(step.name).includes('Check out the exact protected-main'))
  const artifactDownloadIndex = cos.steps.findIndex((step) => String(step.name).includes('Download this run\'s single Android release ingress artifact'))
  const beta23SourceDownload = cos.steps.find((step) => String(step.name).includes('Download the small Beta23 publisher artifact'))
  const beta23SourceDownloadIndex = cos.steps.indexOf(beta23SourceDownload!)
  const cosSourceRestore = cos.steps.find((step) => String(step.name).includes('Prepare the reviewed Beta23 publisher source'))
  const cosSourceRestoreIndex = cos.steps.indexOf(cosSourceRestore!)
  const beta23LocalReuse = cos.steps.find((step) => String(step.name).includes('Reuse the pinned Beta23 APK'))
  const beta23LocalReuseIndex = cos.steps.indexOf(beta23LocalReuse!)
  const beta23FallbackDownload = cos.steps.find((step) => String(step.name).includes('Download this run\'s full Beta23 ingress artifact'))
  const beta23FallbackRestore = cos.steps.find((step) => String(step.name).includes('Restore the Beta23 APK from the run artifact fallback'))
  const mainGuardIndex = cos.steps.findIndex((step) => String(step.name).includes('Require protected current main before any COS request'))
  assert.equal((cos.steps[mainGuardIndex].env as Record<string, unknown> | undefined)?.PSExecutionPolicyPreference, 'RemoteSigned')
  assert.equal(cosCheckout?.if, "inputs.release_candidate != 'beta23'")
  assert.equal(artifactDownloadIndex >= 0 ? cos.steps[artifactDownloadIndex].if : undefined, "inputs.release_candidate != 'beta23'")
  assert.equal(beta23SourceDownload?.if, "inputs.release_candidate == 'beta23'")
  assert.match(String((beta23SourceDownload?.with as Record<string, unknown> | undefined)?.name), /android-beta23-publisher-source-/)
  assert.equal(cosSourceRestore?.if, "inputs.release_candidate == 'beta23'")
  assert.equal(cosSourceRestore?.shell, 'powershell')
  assert.equal((cosSourceRestore?.env as Record<string, unknown> | undefined)?.PSExecutionPolicyPreference, 'RemoteSigned')
  assert.match(String(cosSourceRestore?.run), /Expand-Archive/)
  assert.match(String(cosSourceRestore?.run), /BETA23_COS_SOURCE_FILE_HASH_MISMATCH/)
  assert.match(String(cosSourceRestore?.run), /GITHUB_WORKSPACE/)
  assert.equal(beta23LocalReuse?.if, "inputs.release_candidate == 'beta23'")
  assert.equal((beta23LocalReuse?.env as Record<string, unknown> | undefined)?.PSExecutionPolicyPreference, 'RemoteSigned')
  const productionDependencyInstall = cos.steps.find((step) => String((step as unknown as { name?: string }).name) === 'Install locked production dependencies')
  assert.equal(
    (productionDependencyInstall as unknown as { env?: Record<string, unknown> } | undefined)?.env?.PSExecutionPolicyPreference,
    'RemoteSigned',
  )
  const beta23ActiveRunSteps = cos.steps.filter((step) => {
    const typedStep = step as unknown as { if?: string; run?: string }
    return Boolean(typedStep.run) && (!typedStep.if || typedStep.if.includes("release_candidate == 'beta23'"))
  })
  assert.ok(beta23ActiveRunSteps.length > 0)
  for (const step of beta23ActiveRunSteps) {
    const typedStep = step as unknown as { name?: string; env?: Record<string, unknown> }
    assert.equal(typedStep.env?.PSExecutionPolicyPreference, 'RemoteSigned', `${typedStep.name} must run under the configured Windows policy`)
  }
  assert.match(String(beta23LocalReuse?.run), /android-beta23-release\.mjs/)
  assert.match(String(beta23LocalReuse?.run), /Get-FileHash/)
  assert.match(String(beta23LocalReuse?.run), /BETA23_LOCAL_APK_SHA256_MISMATCH/)
  assert.match(String(beta23LocalReuse?.run), /BETA23_INGRESS_MANIFEST_INVALID/)
  assert.match(String(beta23LocalReuse?.run), /if \(\$manifest\.release_candidate -ne 'beta23' -or\r?\n\s+\[string\]\$manifest\.run_id/)
  assert.doesNotMatch(String(beta23LocalReuse?.run), /if \(\$manifest\.release_candidate -ne 'beta23'\r?\n\s+-or/)
  assert.match(String(beta23FallbackRestore?.run), /if \(\$manifest\.release_candidate -ne 'beta23' -or\r?\n\s+\[string\]\$manifest\.run_id/)
  assert.doesNotMatch(String(beta23FallbackRestore?.run), /if \(\$manifest\.release_candidate -ne 'beta23'\r?\n\s+-or/)
  assert.match(String(beta23FallbackDownload?.if), /steps\.beta23_local_apk\.outputs\.source_path_present != 'true'/)
  assert.match(String((beta23FallbackDownload?.with as Record<string, unknown> | undefined)?.name), /android-beta23-apk-/)
  assert.equal(beta23FallbackRestore?.if, beta23FallbackDownload?.if)
  assert.match(String(beta23FallbackRestore?.run), /BETA23_INGRESS_ARTIFACT_MISMATCH/)
  assert.ok(artifactDownloadIndex >= 0 && beta23SourceDownloadIndex >= 0
    && beta23SourceDownloadIndex < cosSourceRestoreIndex
    && cosSourceRestoreIndex < beta23LocalReuseIndex
    && beta23LocalReuseIndex < cos.steps.indexOf(beta23FallbackDownload!)
    && cos.steps.indexOf(beta23FallbackDownload!) < cos.steps.indexOf(beta23FallbackRestore!)
    && cos.steps.indexOf(beta23FallbackRestore!) < mainGuardIndex)
  assert.equal(cos.permissions?.['id-token'], 'write')
  assert.equal(cos.permissions?.deployments, undefined)
  assert.equal(ingress.permissions?.['id-token'], undefined)
  const stepNames = cos.steps.map((step) => String(step.name))
  assert.equal(stepNames.some((name) => name.toLowerCase().includes('backup')), false)
  const baselineIndex = stepNames.findIndex((name) => name.includes('Capture the current Android Version API baseline'))
  const rc11Index = stepNames.findIndex((name) => name.includes('Upload the immutable RC11 candidate'))
  assert.ok(baselineIndex >= 0 && rc11Index > baselineIndex)
  assert.match(String(cos.steps[rc11Index].run), /publish-rc11/)
  assert.doesNotMatch(workflowText, /backup-code30|backup-code31|CODE30_BACKUP_OBJECT_KEY|CODE31_BACKUP_OBJECT_KEY/)
  assert.match(workflowText, /actions\/upload-artifact@[0-9a-f]{40}/)
  assert.match(workflowText, /actions\/download-artifact@[0-9a-f]{40}/)
  assert.doesNotMatch(workflowText, /continue-on-error:\s*true|cos:DeleteObject|TENCENT_COS_SECRET_(?:ID|KEY)/)
  assert.match(workflowText, /RC11-20261102-152136\.apk/)
  assert.match(workflowText, /verify --print-certs/)
  const configureWorkflowText = read('.github/workflows/configure-android-version.yml')
  assert.equal((configureWorkflowText.match(/verify-android-apk-signature\.mjs/g) || []).length, 79)
  assert.doesNotMatch(configureWorkflowText, /certificate SHA-256 digest.*awk/)
  assert.match(workflowText, /aapt dump badging/)
})

test('Android release infrastructure CI is pull-request-only and does not access production', () => {
  const workflowText = read('.github/workflows/android-release-infra-ci.yml')
  const workflow = parse(workflowText) as {
    on: { pull_request: { branches: string[]; paths: string[] } }
    permissions: Record<string, string>
    jobs: Record<string, { environment?: unknown; permissions?: Record<string, string>; steps: Array<Record<string, unknown>> }>
  }
  assert.deepEqual(Object.keys(workflow.on), ['pull_request'])
  assert.deepEqual(workflow.on.pull_request.branches, ['main'])
  assert.ok(workflow.on.pull_request.paths.includes('.github/workflows/android-release-infra-ci.yml'))
  assert.deepEqual(workflow.permissions, { contents: 'read' })
  const job = workflow.jobs['release-infrastructure']
  assert.equal(job.environment, undefined)
  assert.equal(job.permissions, undefined)
  const commands = job.steps.map((step) => String(step.run || '')).join('\n')
  assert.match(commands, /tsx --test tests\/android-rc11-publish-infrastructure\.test\.ts/)
  assert.match(commands, /tsc --noEmit/)
  assert.match(commands, /eslint scripts\/android-rc11-cos-publish\.mjs/)
  assert.match(commands, /git diff --check/)
  assert.doesNotMatch(workflowText, /workflow_dispatch:|id-token:\s*write|environment:\s*Production|TENCENT_|SERVER_SSH_KEY/)
  assert.ok(workflowText.includes("run: node -e \"console.log(require.resolve('cos-nodejs-sdk-v5'))\""))
  assert.equal((workflowText.match(/cos-nodejs-sdk-v5/g) ?? []).length, 1)
})
test('COS publish simulation uploads only the new immutable candidate and verifies its complete CDN bytes', () => {
  const publisher = read('scripts/android-rc11-cos-publish.mjs')
  const releaseStart = publisher.indexOf('export async function publishRc11Artifact')
  const uploadStart = publisher.indexOf('async function uploadImmutableObject')
  const releaseSection = publisher.slice(releaseStart, publisher.indexOf('async function main'))
  const uploadSection = publisher.slice(uploadStart, publisher.indexOf('function writeOutput'))
  assert.doesNotMatch(publisher, /publishCode30Backup|publishCode31Backup|backup-code30|backup-code31|CODE30_BACKUP_OBJECT_KEY|CODE31_BACKUP_OBJECT_KEY/)
  assert.doesNotMatch(releaseSection, /BACKUP|ROLLBACK/)
  assert.match(releaseSection, /await readIngressArtifact/)
  assert.match(releaseSection, /await uploadImmutableObject/)
  assert.ok(uploadSection.indexOf('await assertObjectAbsent') < uploadSection.indexOf('await multipartUpload'))
  assert.match(publisher, /Timeout: COS_REQUEST_TIMEOUT_MS/)
  assert.match(publisher, /AbortSignal\.timeout\(APK_DOWNLOAD_TIMEOUT_MS\)/)
  assert.ok(uploadSection.indexOf('await multipartUpload') < uploadSection.indexOf('await cos.headObject'))
  assert.ok(uploadSection.indexOf('await cos.headObject') < uploadSection.indexOf('await downloadCos({'))
  assert.match(uploadSection, /stage: `\$\{stage\}_CDN_READBACK`/)
  assert.match(read('scripts/android-rc13-multipart.mjs'), /'x-cos-forbid-overwrite': 'true'/)
  assert.match(publisher, /COS_CUSTOM_DOMAIN_READBACK/)
  assert.equal(publisher.includes('cos.getObject'), false)
  assert.doesNotMatch(publisher, /TENCENT_COS_SECRET_(?:ID|KEY)|DeleteObject|putBucketPolicy|deleteObject/)
})

test('RC3 through RC10 retain timestamp keys while RC11 and RC12 require run-scoped keys', () => {
  const configure = read('.github/workflows/configure-android-version.yml')
  assert.match(configure, /release-beta21-\$\{RELEASE_CANDIDATE\}-\[0-9\]\{8\}-\[0-9\]\{6\}/)
  assert.match(configure, /release-beta21-\$\{RELEASE_CANDIDATE\}-\[0-9\]\{8\}-\[0-9\]\{6\}-run\[0-9\]\+-attempt/)
  assert.match(configure, /expected_current_b64=''[\r\n]+[ \t]*if \[\[/)
  const legacy = 'android/releases/ECFC-1.0.0-beta.21-release-beta21-rc10-20261030-211051.apk'
  assert.match(legacy, /^android\/releases\/ECFC-1\.0\.0-beta\.21-release-beta21-rc10-\d{8}-\d{6}\.apk$/)
  assert.doesNotMatch(legacy, /-run\d+-attempt\d+\.apk$/)
})

test('manual server rollback requires Production, the shared lock, the recorded old SHA, and post-switch health', () => {
  const workflowText = read('.github/workflows/rollback-native-bearer-server.yml')
  const workflow = parse(workflowText) as { concurrency: { group: string; 'cancel-in-progress': boolean }; jobs: Record<string, { environment?: { name?: string }; steps: Array<Record<string, unknown>> }> }
  assert.equal(workflow.concurrency.group, 'production-deploy')
  assert.equal(workflow.concurrency['cancel-in-progress'], false)
  assert.equal(workflow.jobs.rollback.environment?.name, 'Production')
  assert.match(workflowText, /assert-release-main\.mjs/)
  assert.match(workflowText, /EXPECTED_ROLLBACK_SHA/)
  assert.match(workflowText, /scripts\/rollback-production-git\.sh/)
  assert.match(workflowText, /api\/health\/live/)
  assert.match(workflowText, /\[\[ "\$result" == RESTORED/)
  const rollback = read('scripts/rollback-production-git.sh')
  const oldShaCheck = rollback.indexOf('Recorded rollback target does not match the requested rollback SHA')
  const switchCall = rollback.indexOf('deploy_atomic_switch "$rollback_target"')
  assert.ok(oldShaCheck > 0 && switchCall > oldShaCheck)
  assert.match(rollback, /flock -w 360 9/)
  assert.match(rollback, /verify_local_health \|\| die/)
})

test('manual rollback execution simulation rejects stale current, wrong recorded old SHA, and failed health', () => {
  const current = 'c'.repeat(40)
  const old = 'b'.repeat(40)
  const success = {
    expectedProductionSha: current,
    expectedRollbackSha: old,
    rollbackResult: 'RESTORED',
    verifiedRollbackSha: old,
    publicHealthSha: old,
  }
  assert.deepEqual(assertNativeBearerRollbackResult(success), { status: 'VERIFIED', sha: old })
  assert.throws(() => assertNativeBearerRollbackResult({ ...success, expectedProductionSha: old }), /ROLLBACK_EXPECTED_SHA_INVALID/)
  assert.throws(() => assertNativeBearerRollbackResult({ ...success, rollbackResult: 'SKIPPED_CURRENT_SHA_CHANGED' }), /ROLLBACK_SERVER_SHA_NOT_VERIFIED/)
  assert.throws(() => assertNativeBearerRollbackResult({ ...success, verifiedRollbackSha: 'a'.repeat(40) }), /ROLLBACK_SERVER_SHA_NOT_VERIFIED/)
  assert.throws(() => assertNativeBearerRollbackResult({ ...success, publicHealthSha: 'a'.repeat(40) }), /ROLLBACK_PUBLIC_HEALTH_SHA_NOT_VERIFIED/)
})


test('OIDC-only dispatch defaults to verification and is mutually exclusive with release staging', () => {
  const workflowText = read('.github/workflows/publish-android-rc11.yml')
  const workflow = parse(workflowText) as {
    on: { workflow_dispatch: { inputs: Record<string, { default?: boolean; required?: boolean; type?: string }> } }
    jobs: Record<string, { if?: string; needs?: string | string[]; environment?: { name?: string } | string; 'timeout-minutes'?: number; permissions?: Record<string, string>; steps: Array<Record<string, unknown>> }>
  }
  const input = workflow.on.workflow_dispatch.inputs.verify_oidc_only
  assert.equal(input.type, 'boolean')
  assert.equal(input.required, true)
  assert.equal(input.default, true)

  const verify = workflow.jobs.verify_oidc
  const ingress = workflow.jobs.ingress
  const cos = workflow.jobs.cos
  const verifyNodeSetupIndex = verify.steps.findIndex((step) => String(step.uses ?? '').startsWith('actions/setup-node@'))
  const verifyPnpmSetupIndex = verify.steps.findIndex((step) => String(step.uses ?? '').startsWith('pnpm/action-setup@'))
  const cosPnpmSetup = cos.steps.find((step) => String(step.uses ?? '').startsWith('pnpm/action-setup@'))
  const verifyPnpmSetup = verify.steps[verifyPnpmSetupIndex]
  const verifyProductionInstallIndex = verify.steps.findIndex((step) => String(step.run ?? '').trim() === 'pnpm install --prod --frozen-lockfile --ignore-scripts')
  const verifyResolveIndex = verify.steps.findIndex((step) => String(step.run ?? '').includes("require.resolve('cos-nodejs-sdk-v5')"))
  assert.ok(verifyNodeSetupIndex >= 0)
  assert.ok(verifyPnpmSetupIndex > verifyNodeSetupIndex)
  assert.ok(cosPnpmSetup)
  assert.deepEqual(verifyPnpmSetup, cosPnpmSetup)
  assert.ok(verifyProductionInstallIndex > verifyPnpmSetupIndex)
  assert.ok(verifyResolveIndex > verifyProductionInstallIndex)
  assert.match(read('.github/workflows/android-release-infra-ci.yml'), /require\.resolve\('cos-nodejs-sdk-v5'\)/)
  assert.equal(verify['timeout-minutes'], 10)
  assert.equal(ingress['timeout-minutes'], 20)
  assert.equal(cos['timeout-minutes'], 60)
  assert.match(verify.if ?? '', /inputs\.verify_oidc_only == true/)
  assert.match(ingress.if ?? '', /inputs\.verify_oidc_only == false/)
  assert.match(cos.if ?? '', /inputs\.verify_oidc_only == false/)
  assert.equal(verify.needs, undefined)
  assert.equal(typeof verify.environment === 'object' ? verify.environment?.name : verify.environment, 'Production')
  assert.equal(verify.permissions?.['id-token'], 'write')
  assert.equal(verify.permissions?.contents, 'read')
  const verifySteps = JSON.stringify(verify.steps)
  assert.match(verifySteps, /scripts\/android-rc11-cos-publish\.mjs verify-cos-readonly/)
  assert.match(verifySteps, /TENCENT_COS_BUCKET/)
  assert.match(verifySteps, /TENCENT_COS_REGION/)
  assert.doesNotMatch(verifySteps, /putObject|multipartUpload|multipartAbort|uploadFile|publish-rc13|backup-code30|upload-artifact|rollback|version-api/i)
  const verifyStep = verify.steps.find((step) => String(step.run ?? '').includes('verify-cos-readonly')) as { env: Record<string, string> }
  const rc13PublishStep = cos.steps.find((step) => String(step.run ?? '').includes('publish-rc13')) as { env: Record<string, string> }
  assert.ok(verifyStep)
  assert.ok(rc13PublishStep)
  for (const name of [
    'TENCENT_CAM_OIDC_AUDIENCE',
    'TENCENT_EXPECTED_OIDC_SUBJECT',
    'TENCENT_CAM_PROVIDER_ID',
    'TENCENT_CAM_ROLE_ARN',
    'TENCENT_STS_REGION',
    'TENCENT_COS_BUCKET',
    'TENCENT_COS_REGION',
  ]) assert.equal(verifyStep.env[name], rc13PublishStep.env[name], `verify/staging env mismatch: ${name}`)
})

test('STS lease requests two hours and logs expiry without credential values', () => {
  assert.equal(COS_STS_DURATION_SECONDS, 7200)
  assert.equal(COS_STS_MINIMUM_UPLOAD_REMAINING_SECONDS, 900)
  const info = getStsExpiryInfo({ ExpiredTime: 1_900_000_000 }, 1_800_000_000_000)
  assert.equal(info.expiredAt, '2030-03-17T17:46:40.000Z')
  assert.equal(info.remainingSeconds, 100_000_000)
  assert.throws(
    () => assertStsCredentialLifetime({ ExpiredTime: Math.floor((1_800_000_000_000 + 899_000) / 1000) }, 900, 1_800_000_000_000),
    /TENCENT_STS_CREDENTIALS_INSUFFICIENT_LIFETIME/,
  )
  assert.equal(assertStsCredentialLifetime({ ExpiredTime: Math.floor((1_800_000_000_000 + 900_000) / 1000) }, 900, 1_800_000_000_000).remainingSeconds, 900)
})

test('read-only COS gate checks bucket versioning and signed HEAD, then range-reads the existing HTTPS custom domain', async () => {
  const calls: Array<{ method: string; options: Record<string, unknown> }> = []
  const logs: string[] = []
  const rangeUrl = 'https://media.ecfc.fans/media/' + CODE32_ROLLBACK_OBJECT_KEY
  let requestUrl = ''
  let requestInit: RequestInit | undefined
  const cos = {
    getBucketVersioning: async (options: Record<string, unknown>) => {
      calls.push({ method: 'GetBucketVersioning', options })
      return { VersioningConfiguration: {} }
    },
    headObject: async (options: Record<string, unknown>) => {
      calls.push({ method: 'HeadObject', options })
      return { statusCode: 200, headers: { 'content-length': String(RC12_BASELINE.size) } }
    },
  }
  const result = await verifyCosReadOnlyAccess({
    cos,
    bucket: 'ecfc-1306412725',
    region: 'ap-guangzhou',
    log: (line) => logs.push(line),
    fetchImpl: async (input, init) => {
      requestUrl = String(input)
      requestInit = init
      return responseWithUrl(rangeUrl, 206, {
        'content-length': '1',
        'content-range': 'bytes 0-0/' + RC12_BASELINE.size,
      }, Buffer.from([0]))
    },
  })
  assert.deepEqual(calls.map((call) => call.method), ['GetBucketVersioning', 'HeadObject'])
  assert.equal(calls[0].options.Bucket, 'ecfc-1306412725')
  assert.equal(calls[0].options.Region, 'ap-guangzhou')
  assert.equal(calls[1].options.Key, CODE32_ROLLBACK_OBJECT_KEY)
  assert.equal(requestUrl, rangeUrl)
  assert.equal(requestInit?.method, 'GET')
  assert.deepEqual(requestInit?.headers, { Range: 'bytes=0-0' })
  assert.equal(requestInit?.redirect, 'error')
  assert.ok(requestInit?.signal instanceof AbortSignal)
  assert.equal(new Headers(requestInit?.headers).has('authorization'), false)
  assert.equal(result.versioning, 'DISABLED')
  assert.equal(result.headObject, 'PASS')
  assert.equal(result.customDomainRangeGet, 'PASS')
  assert.match(logs.join('\n'), /COS_BUCKET_VERSIONING_RESPONSE=\{"VersioningConfiguration":\{\}\}/)
  assert.match(logs.join('\n'), /HeadObject=PASS CustomDomainRangeGet=PASS/)
  assert.doesNotMatch(logs.join('\n'), /media\.ecfc|Authorization|SecurityToken|SecretKey/)
})

test('read-only COS gate fails closed on custom-domain 403 or invalid Range responses with safe diagnostics', async () => {
  for (const [response, expectedError] of [
    [responseWithUrl('https://media.ecfc.fans/media/' + CODE32_ROLLBACK_OBJECT_KEY, 403, {
      'content-length': '32',
      'x-request-id': 'range-read-request-123',
    }, Buffer.from('DownloadForbidden')), /COS_CUSTOM_DOMAIN_RANGE_GET_FAILED/],
    [responseWithUrl('https://media.ecfc.fans/media/' + CODE32_ROLLBACK_OBJECT_KEY, 200, {
      'content-length': String(RC12_BASELINE.size),
    }, Buffer.from([0])), /COS_CUSTOM_DOMAIN_RANGE_GET_FAILED/],
  ] as const) {
    const logs: string[] = []
    let objectHeadCalls = 0
    await assert.rejects(verifyCosReadOnlyAccess({
      cos: {
        getBucketVersioning: async () => ({ VersioningConfiguration: {} }),
        headObject: async () => {
          objectHeadCalls++
          return { statusCode: 200, headers: { 'content-length': String(RC12_BASELINE.size) } }
        },
      },
      bucket: 'ecfc-1306412725',
      region: 'ap-guangzhou',
      log: (line) => logs.push(line),
      fetchImpl: async (input, init) => {
        assert.equal(String(input), 'https://media.ecfc.fans/media/' + CODE32_ROLLBACK_OBJECT_KEY)
        assert.equal(init?.method, 'GET')
        assert.equal(init?.redirect, 'error')
        assert.equal(new Headers(init?.headers).has('authorization'), false)
        return response
      },
    }), expectedError)
    assert.equal(objectHeadCalls, 1)
    assert.match(logs.join('\n'), /COS_CUSTOM_DOMAIN_RANGE_GET_FAILED/)
    if ((response as Response).status === 403) assert.match(logs.join('\n'), /http_status=403 .*request_id=range-read-request-123/)
    assert.doesNotMatch(logs.join('\n'), /media\.ecfc|DownloadForbidden|Authorization|SecurityToken|SecretKey/)
  }
})

test('uploaded object readback downloads full bytes through the configured HTTPS custom domain and verifies SHA-256', async (t) => {
  const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'ecfc-custom-domain-readback-'))
  t.after(async () => rm(temporaryDirectory, { recursive: true, force: true }))
  const body = Buffer.from('fixed APK readback fixture')
  const expectedSha256 = createHash('sha256').update(body).digest('hex').toUpperCase()
  const filePath = path.join(temporaryDirectory, 'code32.apk')
  const expectedUrl = 'https://media.ecfc.fans/media/' + CODE32_ROLLBACK_OBJECT_KEY
  let requestInit: RequestInit | undefined
  const result = await downloadCosObject({
    key: CODE32_ROLLBACK_OBJECT_KEY,
    filePath,
    expected: { size: body.length, sha256: expectedSha256 },
    fetchImpl: async (input, init) => {
      assert.equal(String(input), expectedUrl)
      requestInit = init
      return responseWithUrl(expectedUrl, 200, { 'content-length': String(body.length) }, body)
    },
  })
  assert.equal(result.size, body.length)
  assert.equal(result.sha256, expectedSha256)
  assert.equal(result.url, expectedUrl)
  assert.equal(requestInit?.redirect, 'error')
  assert.equal(new Headers(requestInit?.headers).has('authorization'), false)
  assert.deepEqual(await readFile(filePath), body)
})

test('code32 rollback source validation uses the HTTPS custom domain and rejects forbidden or redirected downloads', async () => {
  const expectedUrl = 'https://media.ecfc.fans/media/' + CODE32_ROLLBACK_OBJECT_KEY
  let requestInit: RequestInit | undefined
  const source = await verifyRollbackSourceRange('rc13', async (input, init) => {
    assert.equal(String(input), expectedUrl)
    requestInit = init
    return responseWithUrl(expectedUrl, 206, {
      'content-length': '1',
      'content-range': 'bytes 0-0/' + RC12_BASELINE.size,
    }, Buffer.from([0]))
  })
  assert.equal(source.code, 32)
  assert.equal(source.key, CODE32_ROLLBACK_OBJECT_KEY)
  assert.equal(requestInit?.redirect, 'error')
  assert.deepEqual(requestInit?.headers, { Range: 'bytes=0-0' })

  await assert.rejects(verifyRollbackSourceRange('rc13', async () => responseWithUrl(
    expectedUrl, 403, { 'x-request-id': 'forbidden' }, Buffer.from('denied'),
  )), /CODE32_ROLLBACK_SOURCE_UNAVAILABLE/)
  await assert.rejects(verifyRollbackSourceRange('rc13', async () => responseWithUrl(
    'https://elsewhere.example/apk', 206, {
      'content-range': 'bytes 0-0/' + RC12_BASELINE.size,
    }, Buffer.from([0]),
  )), /CODE32_ROLLBACK_SOURCE_UNAVAILABLE/)
})

test('existing app download route and release preflight share the configured HTTPS custom domain', () => {
  const route = read('lib/app-download.ts')
  const publisher = read('scripts/android-rc11-cos-publish.mjs')
  assert.match(route, /PUBLIC_APK_BASE_URL = 'https:\/\/media\.ecfc\.fans\/media'/)
  assert.match(publisher, /CDN_BASE_URL = 'https:\/\/media\.ecfc\.fans\/media\/'/)
  assert.match(route, /url\.hostname === 'media\.ecfc\.fans'/)
  assert.match(route, /url\.protocol === 'https:'/)
})

test('read-only COS gate fails closed for enabled, suspended, and unknown versioning states', async () => {
  for (const [configuration, error] of [
    [{ Status: 'Enabled' }, /COS_BUCKET_VERSIONING_ENABLED/],
    [{ Status: 'Suspended' }, /COS_BUCKET_VERSIONING_SUSPENDED/],
    [{ Unexpected: 'value' }, /COS_BUCKET_VERSIONING_UNKNOWN/],
  ] as const) {
    let objectReads = 0
    const rangeUrl = 'https://media.ecfc.fans/media/' + CODE32_ROLLBACK_OBJECT_KEY
    await assert.rejects(verifyCosReadOnlyAccess({
      cos: {
        getBucketVersioning: async () => ({ VersioningConfiguration: configuration }),
        headObject: async () => { objectReads++; return { statusCode: 200, headers: { 'content-length': String(RC12_BASELINE.size) } } },
      },
      bucket: 'ecfc-1306412725',
      region: 'ap-guangzhou',
      log: () => {},
      fetchImpl: async (input, init) => {
        objectReads++
        assert.equal(String(input), rangeUrl)
        assert.equal(init?.method, 'GET')
        assert.equal(init?.redirect, 'error')
        return responseWithUrl(rangeUrl, 206, {
          'content-length': '1',
          'content-range': 'bytes 0-0/' + RC12_BASELINE.size,
        }, Buffer.from([0]))
      },
    }), error)
    assert.equal(objectReads, 0)
  }
})

test('OIDC endpoint diagnostic parses credentials and emits only the seven allowed fields', () => {
  const workflow = parse(read('.github/workflows/publish-android-rc11.yml')) as {
    jobs: Record<string, { steps: Array<{ id?: string; run?: string; env?: unknown }> }>
  }
  const steps = workflow.jobs.verify_oidc.steps
  const diagnostic = steps.find((step) => step.id === 'diagnose_oidc_endpoint')
  assert.ok(diagnostic)
  const run = diagnostic.run ?? ''
  assert.match(run, /process\.env\.ACTIONS_ID_TOKEN_REQUEST_URL/)
  assert.match(run, /process\.env\.ACTIONS_ID_TOKEN_REQUEST_TOKEN/)
  assert.doesNotMatch(
    run,
    /\bfetch\s*\(|\bcurl\b|https?\.request|core\.getIDToken|AssumeRoleWithWebIdentity|\bSTS\b|\bCOS\b|TENCENT_COS_|putObject|publish-rc11|backup-code30|upload-artifact|rollback|version-api|configure-android-version|\/api\/app\/version|verify-oidc/i
  )
  assert.equal(diagnostic.env, undefined)
  assert.ok(steps.indexOf(diagnostic) < steps.findIndex((step) => (step.run ?? '').includes('verify-cos-readonly')))
  const js = run.match(/node <<'NODE'\n([\s\S]*?)\nNODE/)?.[1]
  assert.ok(js)
  const expectedFields = [
    'OIDC_URL_PRESENT',
    'OIDC_TOKEN_PRESENT',
    'OIDC_URL_LENGTH',
    'OIDC_PROTOCOL',
    'OIDC_HOSTNAME',
    'OIDC_PORT',
    'OIDC_CREDENTIALS',
  ]
  const runDiagnostic = (endpoint: string, token: string) => {
    const result = spawnSync(process.execPath, ['-e', js], {
      encoding: 'utf8',
      env: { ...process.env, ACTIONS_ID_TOKEN_REQUEST_URL: endpoint, ACTIONS_ID_TOKEN_REQUEST_TOKEN: token },
    })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stderr, '')
    const lines = result.stdout.trimEnd().split(/\r?\n/)
    assert.deepEqual(lines.map((line) => line.slice(0, line.indexOf('='))), expectedFields)
    const output = Object.fromEntries(lines.map((line) => {
      const separator = line.indexOf('=')
      return [line.slice(0, separator), line.slice(separator + 1)]
    })) as Record<string, string>
    return { lines, output }
  }

  const hidden = ['diagnostic-user', 'diagnostic-password', 'query-secret', 'dummy-request-token']
  const credentialUrl = 'https://diagnostic-user:diagnostic-password@oidc.example.test:8443/request?key=query-secret'
  const credentialResult = runDiagnostic(credentialUrl, 'dummy-request-token')
  assert.equal(credentialResult.output.OIDC_CREDENTIALS, 'YES')
  assert.equal(credentialResult.output.OIDC_HOSTNAME, 'oidc.example.test')
  assert.equal(credentialResult.output.OIDC_PORT, '8443')
  assert.ok(hidden.every((value) => !credentialResult.lines.join('\n').includes(value)))

  const usernameOnlyUrl = 'https://diagnostic-user@oidc.example.test:8443/request?key=query-secret'
  const usernameOnlyResult = runDiagnostic(usernameOnlyUrl, 'dummy-request-token')
  assert.equal(usernameOnlyResult.output.OIDC_CREDENTIALS, 'YES')
  assert.ok(hidden.every((value) => !usernameOnlyResult.lines.join('\n').includes(value)))
  const passwordOnlyUrl = 'https://:diagnostic-password@oidc.example.test:8443/request?key=query-secret'
  const passwordOnlyResult = runDiagnostic(passwordOnlyUrl, 'dummy-request-token')
  assert.equal(passwordOnlyResult.output.OIDC_CREDENTIALS, 'YES')
  assert.ok(hidden.every((value) => !passwordOnlyResult.lines.join('\n').includes(value)))

  const publicUrl = 'https://oidc.example.test:443/request?key=query-secret'
  const publicResult = runDiagnostic(publicUrl, 'dummy-request-token')
  assert.equal(publicResult.output.OIDC_CREDENTIALS, 'NO')
  assert.equal(publicResult.output.OIDC_PORT, '443')
  assert.ok(hidden.every((value) => !publicResult.lines.join('\n').includes(value)))

  const invalidResult = runDiagnostic('https://[invalid', 'dummy-request-token')
  assert.equal(invalidResult.output.OIDC_CREDENTIALS, 'INVALID')
  assert.equal(invalidResult.output.OIDC_PROTOCOL, 'INVALID')
  assert.equal(invalidResult.output.OIDC_HOSTNAME, 'INVALID')
  assert.equal(invalidResult.output.OIDC_PORT, 'INVALID')
  assert.ok(hidden.every((value) => !invalidResult.lines.join('\n').includes(value)))

  const missingResult = runDiagnostic('', '')
  assert.equal(missingResult.output.OIDC_URL_PRESENT, 'NO')
  assert.equal(missingResult.output.OIDC_TOKEN_PRESENT, 'NO')
  assert.equal(missingResult.output.OIDC_URL_LENGTH, '0')
  assert.equal(missingResult.output.OIDC_PROTOCOL, 'NONE')
  assert.equal(missingResult.output.OIDC_HOSTNAME, 'NONE')
  assert.equal(missingResult.output.OIDC_PORT, 'NONE')
  assert.equal(missingResult.output.OIDC_CREDENTIALS, 'INVALID')
})

test('OIDC-only verifier reuses the STS exchange, validates trust, and never returns credentials', async () => {
  const claims = {
    iss: 'https://token.actions.githubusercontent.com',
    aud: ['configured-test-audience'],
    sub: EXPECTED_OIDC_SUBJECT,
    environment: 'Production',
    repository: 'andkdiids/EasonFansClub',
    ref: 'refs/heads/main',
    event_name: 'workflow_dispatch',
    workflow_ref: testWorkflowRef,
  }
  const jwt = `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.test-signature`
  const env = {
    TENCENT_CAM_OIDC_AUDIENCE: 'configured-test-audience',
    TENCENT_EXPECTED_OIDC_SUBJECT: EXPECTED_OIDC_SUBJECT,
    TENCENT_CAM_PROVIDER_ID: 'configured-test-provider',
    TENCENT_CAM_ROLE_ARN: 'qcs::cam::uin/123456789:roleName/test-role',
    TENCENT_STS_REGION: 'ap-guangzhou',
    GITHUB_WORKFLOW_REF: testWorkflowRef,
    GITHUB_RUN_ID: testRun.runId,
    GITHUB_RUN_ATTEMPT: testRun.runAttempt,
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://pipelines.actions.githubusercontent.com/request',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'test-request-credential',
  }
  const requests: Array<{ url: string; init?: RequestInit }> = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input)
    requests.push({ url, init })
    if (url.startsWith('https://pipelines.actions.githubusercontent.com/')) {
      assert.equal(new URL(url).searchParams.get('audience'), env.TENCENT_CAM_OIDC_AUDIENCE)
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-request-credential')
      return new Response(JSON.stringify({ value: jwt }), { status: 200 })
    }
    assert.equal(url, 'https://sts.tencentcloudapi.com')
    assert.equal(init?.method, 'POST')
    assert.equal(new Headers(init?.headers).get('x-tc-action'), 'AssumeRoleWithWebIdentity')
    const body = JSON.parse(String(init?.body))
    assert.equal(body.DurationSeconds, 7200)
    assert.equal(body.WebIdentityToken, jwt)
    assert.equal(body.RoleSessionName, 'gha-123456789-2')
    assert.equal(body.RoleArn, env.TENCENT_CAM_ROLE_ARN)
    assert.equal(body.ProviderId, env.TENCENT_CAM_PROVIDER_ID)
    return new Response(JSON.stringify({ Response: {
      Credentials: { TmpSecretId: 'test-temporary-id', TmpSecretKey: 'test-temporary-key', Token: 'test-session-token' },
      ExpiredTime: 1_900_000_000,
    } }), { status: 200 })
  }

  const stsLogs: string[] = []
  assert.equal(await verifyOidcSts({ env, fetchImpl, now: () => 1_800_000_000_000, log: (line) => stsLogs.push(line) }), true)
  assert.equal(requests.length, 2)
  assert.ok(requests[0].url.startsWith('https://pipelines.actions.githubusercontent.com/'))
  assert.equal(requests[1].url, 'https://sts.tencentcloudapi.com')
  assert.match(stsLogs.join('\n'), /TENCENT_STS_EXPIRED_TIME=2030-03-17T17:46:40\.000Z TENCENT_STS_REMAINING_SECONDS=100000000/)
  assert.doesNotMatch(stsLogs.join('\n'), /test-temporary-id|test-temporary-key|test-session-token|test-request-credential/)
})

test('OIDC endpoint validation accepts official endpoints and rejects unsafe URL variants before any request', async () => {
  const claims = {
    iss: 'https://token.actions.githubusercontent.com',
    aud: ['configured-test-audience'],
    sub: EXPECTED_OIDC_SUBJECT,
    environment: 'Production',
    repository: 'andkdiids/EasonFansClub',
    ref: 'refs/heads/main',
    event_name: 'workflow_dispatch',
    workflow_ref: testWorkflowRef,
  }
  const jwt = `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.test-signature`
  const baseEnv = {
    TENCENT_CAM_OIDC_AUDIENCE: 'configured-test-audience',
    TENCENT_EXPECTED_OIDC_SUBJECT: EXPECTED_OIDC_SUBJECT,
    TENCENT_CAM_PROVIDER_ID: 'configured-test-provider',
    TENCENT_CAM_ROLE_ARN: 'qcs::cam::uin/123456789:roleName/test-role',
    TENCENT_STS_REGION: 'ap-guangzhou',
    GITHUB_WORKFLOW_REF: testWorkflowRef,
    GITHUB_RUN_ID: testRun.runId,
    GITHUB_RUN_ATTEMPT: testRun.runAttempt,
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'test-request-credential',
  }
  const fetchFor = (expectedOidcHostname: string, requests: string[]) => async (input: RequestInfo | URL) => {
    const requestUrl = String(input)
    requests.push(requestUrl.startsWith('https://sts.tencentcloudapi.com') ? 'sts' : 'github-oidc')
    if (requestUrl.startsWith('https://sts.tencentcloudapi.com')) {
      return new Response(JSON.stringify({ Response: {
        Credentials: {
          TmpSecretId: 'test-temporary-id',
          TmpSecretKey: 'test-temporary-key',
          Token: 'test-session-token',
        },
        ExpiredTime: 1_900_000_000,
      } }), { status: 200 })
    }
    assert.equal(new URL(requestUrl).hostname, expectedOidcHostname)
    return new Response(JSON.stringify({ value: jwt }), { status: 200 })
  }

  const allowedEndpoints = [
    ['https://pipelines.actions.githubusercontent.com/request', 'pipelines.actions.githubusercontent.com'],
    ['https://run-actions-2-azure-eastus.actions.githubusercontent.com/request', 'run-actions-2-azure-eastus.actions.githubusercontent.com'],
  ] as const
  for (const [endpoint, hostname] of allowedEndpoints) {
    const requests: string[] = []
    assert.equal(await verifyOidcSts({
      env: { ...baseEnv, ACTIONS_ID_TOKEN_REQUEST_URL: endpoint },
      fetchImpl: fetchFor(hostname, requests),
    }), true)
    assert.deepEqual(requests, ['github-oidc', 'sts'])
  }

  const rejectedEndpoints = [
    'https://evilactions.githubusercontent.com/request',
    'https://actions.githubusercontent.com.example.com/request',
    'http://run-actions-2-azure-eastus.actions.githubusercontent.com/request',
    'https://run-actions-2-azure-eastus.actions.githubusercontent.com:8443/request',
    'https://diagnostic-user:diagnostic-password@run-actions-2-azure-eastus.actions.githubusercontent.com/request',
  ]
  for (const endpoint of rejectedEndpoints) {
    const requests: string[] = []
    await assert.rejects(
      verifyOidcSts({
        env: { ...baseEnv, ACTIONS_ID_TOKEN_REQUEST_URL: endpoint },
        fetchImpl: fetchFor('unused.example.invalid', requests),
      }),
      (error: Error) => error.message === 'GITHUB_OIDC_ENDPOINT_INVALID',
    )
    assert.deepEqual(requests, [])
  }

  const requests: string[] = []
  const missingUrlEnv = { ...baseEnv, ACTIONS_ID_TOKEN_REQUEST_URL: undefined }
  await assert.rejects(
    verifyOidcSts({
      env: missingUrlEnv,
      fetchImpl: fetchFor('unused.example.invalid', requests),
    }),
    (error: Error) => error.message === 'GITHUB_OIDC_ENDPOINT_UNAVAILABLE',
  )
  assert.deepEqual(requests, [])
})
test('OIDC-only STS errors are explicit and omit untrusted response details', async () => {
  const claims = {
    iss: 'https://token.actions.githubusercontent.com',
    aud: ['configured-test-audience'],
    sub: EXPECTED_OIDC_SUBJECT,
    environment: 'Production',
    repository: 'andkdiids/EasonFansClub',
    ref: 'refs/heads/main',
    event_name: 'workflow_dispatch',
    workflow_ref: testWorkflowRef,
  }
  const jwt = `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.test-signature`
  const env = {
    TENCENT_CAM_OIDC_AUDIENCE: 'configured-test-audience',
    TENCENT_EXPECTED_OIDC_SUBJECT: EXPECTED_OIDC_SUBJECT,
    TENCENT_CAM_PROVIDER_ID: 'configured-test-provider',
    TENCENT_CAM_ROLE_ARN: 'qcs::cam::uin/123456789:roleName/test-role',
    TENCENT_STS_REGION: 'ap-guangzhou',
    GITHUB_WORKFLOW_REF: testWorkflowRef,
    GITHUB_RUN_ID: testRun.runId,
    GITHUB_RUN_ATTEMPT: testRun.runAttempt,
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://pipelines.actions.githubusercontent.com/request',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'test-request-credential',
  }
  const fetchImpl: typeof fetch = async (input) => {
    if (String(input).startsWith('https://pipelines.actions.githubusercontent.com/')) {
      return new Response(JSON.stringify({ value: jwt }), { status: 200 })
    }
    return new Response(JSON.stringify({ Response: { Error: { Code: 'InvalidIdentityToken', Message: 'sensitive-provider-detail' } } }), { status: 200 })
  }
  await assert.rejects(verifyOidcSts({ env, fetchImpl }), (error: Error) => {
    assert.equal(error.message, 'TENCENT_STS_REJECTED_WEB_IDENTITY')
    assert.doesNotMatch(error.message, /test-request-credential|sensitive-provider-detail/)
    return true
  })
})


test('Beta22 staging and metadata publication retain same-run ingress, full signature checks, and code34 CAS', () => {
  const stage = parse(read('.github/workflows/publish-android-rc11.yml')) as { jobs: Record<string, { steps: Array<{ if?: string; id?: string; run?: string }> }> }
  const ingress = stage.jobs.ingress.steps.map(step => step.run || '').join('\n')
  assert.match(ingress, /releaseCandidate -eq 'beta22'/)
  const beta22Ingress = ingress.slice(ingress.indexOf("releaseCandidate -eq 'beta22'"), ingress.indexOf("} else { throw 'RELEASE_CANDIDATE_INVALID'"))
  assert.match(beta22Ingress, /expectedCode = '35'/)
  assert.match(beta22Ingress, /expectedVersionName = '1.0.0-beta.22'/)
  const workflow = parse(read('.github/workflows/configure-android-version.yml')) as { concurrency: { group: string }; jobs: { configure: { steps: Array<{ if?: string; id?: string; run?: string }> } } }
  assert.equal(workflow.concurrency.group, 'production-deploy')
  const baseline = workflow.jobs.configure.steps.find(step => step.id === 'beta22-baseline')
  assert.ok(baseline)
  assert.equal(baseline.if, "inputs.release_candidate == 'beta22'")
  assert.match(baseline.run || '', /verify_apk.*35.*1.0.0-beta.22/)
  assert.match(baseline.run || '', /CODE34_ROLLBACK_SOURCE_VERIFIED=YES/)
  assert.match(baseline.run || '', /versionCode == 34/)
  assert.match(baseline.run || '', /verify-android-apk-signature.mjs/)
  const allRuns = workflow.jobs.configure.steps.map(step => step.run || '').join('\n')
  assert.match(allRuns, /ANDROID_BETA22_ARTIFACT_PIN_B64/)
  assert.match(allRuns, /ANDROID_EXPECTED_CURRENT_B64/)
  assert.match(allRuns, /flock -n/)
})

test('Beta23 staging and metadata publication retain same-run ingress, full signature checks, and code35 CAS', () => {
  const stage = parse(read('.github/workflows/publish-android-rc11.yml')) as { jobs: Record<string, { 'runs-on'?: unknown; steps: Array<{ if?: string; id?: string; run?: string }> }> }
  assert.equal(stage.jobs.cos['runs-on'], "${{ inputs.release_candidate == 'beta23' && fromJSON('[\"self-hosted\",\"Windows\",\"X64\",\"rc11-artifact-ingress\"]') || 'ubuntu-22.04' }}")
  const ingress = stage.jobs.ingress.steps.map(step => step.run || '').join('\n')
  assert.match(ingress, /releaseCandidate -eq 'beta23'/)
  const beta23Ingress = ingress.slice(ingress.indexOf("releaseCandidate -eq 'beta23'"), ingress.indexOf("} else { throw 'RELEASE_CANDIDATE_INVALID'"))
  assert.match(beta23Ingress, /android-beta23-release\.mjs.*validate/)
  assert.match(beta23Ingress, /expectedCode = '36'/)
  assert.match(beta23Ingress, /expectedVersionName = '1\.0\.0-beta\.23'/)
  assert.match(ingress, /apksigner verify --verbose --print-certs/)
  assert.match(ingress, /releaseCandidate -in @\('rc13', 'rc14', 'beta22', 'beta23'\)/)
  const workflow = parse(read('.github/workflows/configure-android-version.yml')) as { concurrency: { group: string }; jobs: { configure: { steps: Array<{ if?: string; id?: string; run?: string }> } } }
  assert.equal(workflow.concurrency.group, 'production-deploy')
  const baseline = workflow.jobs.configure.steps.find(step => step.id === 'beta23-baseline')
  assert.ok(baseline)
  assert.equal(baseline.if, "inputs.release_candidate == 'beta23'")
  assert.match(baseline.run || '', /verify_apk.*36.*1\.0\.0-beta\.23/)
  assert.match(baseline.run || '', /beta23_apk="\$\{RUNNER_TEMP\}\/ecfc-beta21-beta23\.apk"/)
  assert.match(baseline.run || '', /CODE35_ROLLBACK_SOURCE_VERIFIED=YES/)
  assert.match(baseline.run || '', /versionCode == 35/)
  assert.match(baseline.run || '', /verify-android-apk-signature\.mjs/)
  const allRuns = workflow.jobs.configure.steps.map(step => step.run || '').join('\n')
  assert.match(allRuns, /ANDROID_BETA23_ARTIFACT_PIN_B64/)
  assert.match(allRuns, /expected_version_code=36/)
  assert.match(allRuns, /flock -n/)
  const rollbackText = read('.github/workflows/rollback-android-version-to-code33.yml')
  assert.match(rollbackText, /target_version_code == '35'/)
  assert.match(rollbackText, /expected_beta23_object_key/)
  assert.match(rollbackText, /ANDROID_RELEASE_OPERATION=rollback-code35/)
  assert.match(rollbackText, /BETA23_ROLLBACK_OBJECT_KEY_INVALID/)
  assert.match(rollbackText, /VERSION_API_CODE35_RESTORED=VERIFIED/)
  assert.match(rollbackText, /PUBLIC_VERSION_API_CODE35_RESTORED=VERIFIED/)
  assert.doesNotMatch(rollbackText, /DATABASE_URL|prisma migrate|migration deploy/i)
})

test('Beta24 metadata publication retains full signature checks and code36 CAS', () => {
  const workflow = parse(read('.github/workflows/configure-android-version.yml')) as { concurrency: { group: string }; jobs: { configure: { steps: Array<{ if?: string; id?: string; run?: string }> } } }
  assert.equal(workflow.concurrency.group, 'production-deploy')
  const baseline = workflow.jobs.configure.steps.find(step => step.id === 'beta24-baseline')
  assert.ok(baseline)
  assert.equal(baseline.if, "inputs.release_candidate == 'beta24' && inputs.verify_only != true")
  assert.match(baseline.run || '', /verify_apk.*37.*1\.0\.0-beta\.24/)
  assert.match(baseline.run || '', /beta24_apk="\$\{RUNNER_TEMP\}\/ecfc-beta21-beta24\.apk"/)
  assert.match(baseline.run || '', /CODE36_ROLLBACK_SOURCE_VERIFIED=YES/)
  assert.match(baseline.run || '', /versionCode == 36/)
  assert.match(baseline.run || '', /verify-android-apk-signature\.mjs/)
  const allRuns = workflow.jobs.configure.steps.map(step => step.run || '').join('\n')
  assert.match(allRuns, /ANDROID_BETA24_ARTIFACT_PIN_B64/)
  assert.match(allRuns, /expected_version_code=37/)
  assert.match(allRuns, /LIVE_BETA24_DOWNLOAD=VERIFIED/)
  assert.match(allRuns, /expectedCode === '37' \? '1\.0\.0-beta\.24'/)
  assert.match(allRuns, /flock -n/)
})

test('Beta26 metadata publication is pin-driven, keeps code37 CAS, and verifies the live download', () => {
  const workflow = parse(read('.github/workflows/configure-android-version.yml')) as { concurrency: { group: string }; jobs: { configure: { steps: Array<{ if?: string; id?: string; run?: string }> } } }
  assert.equal(workflow.concurrency.group, 'production-deploy')
  const baseline = workflow.jobs.configure.steps.find(step => step.id === 'beta26-baseline')
  assert.ok(baseline)
  assert.equal(baseline.if, "inputs.release_candidate == 'beta26' && inputs.verify_only != true")
  assert.match(baseline.run || '', /verify_apk.*39.*1\.0\.0-beta\.26/)
  assert.match(baseline.run || '', /beta26_apk="\$\{RUNNER_TEMP\}\/ecfc-beta21-beta26\.apk"/)
  assert.match(baseline.run || '', /CODE37_ROLLBACK_SOURCE_VERIFIED=YES/)
  assert.match(baseline.run || '', /versionCode == 37/)
  assert.match(baseline.run || '', /verify-android-apk-signature\.mjs/)
  const allRuns = workflow.jobs.configure.steps.map(step => step.run || '').join('\n')
  assert.match(allRuns, /ANDROID_BETA26_ARTIFACT_PIN_B64/)
  assert.match(allRuns, /expected_version_code=39/)
  assert.match(allRuns, /LIVE_BETA26_DOWNLOAD=VERIFIED/)
  assert.match(allRuns, /expectedCode === '39' \? '1\.0\.0-beta\.26'/)
  assert.match(allRuns, /flock -n/)
  const metadata = read('.github/workflows/configure-android-version.yml')
  assert.match(metadata, /- beta26/)
  assert.match(metadata, /BETA26_OBJECT_KEY_MISMATCH/)
  const script = read('scripts/update-android-version-env.mjs')
  assert.match(script, /BETA26_CODE37_CAS_BASELINE_REQUIRED/)
  assert.match(script, /BETA26_ARTIFACT_PIN_NOT_READY/)
})

test('Beta27 metadata publication is pin-driven, keeps code39 CAS, and verifies the live download', () => {
  const workflow = parse(read('.github/workflows/configure-android-version.yml')) as { concurrency: { group: string }; jobs: { configure: { steps: Array<{ if?: string; id?: string; run?: string }> } } }
  assert.equal(workflow.concurrency.group, 'production-deploy')
  const baseline = workflow.jobs.configure.steps.find(step => step.id === 'beta27-baseline')
  assert.ok(baseline)
  assert.equal(baseline.if, "inputs.release_candidate == 'beta27' && inputs.verify_only != true")
  assert.match(baseline.run || '', /verify_apk.*40.*1\.0\.0-beta\.27/)
  assert.match(baseline.run || '', /beta27_apk="\$\{RUNNER_TEMP\}\/ecfc-beta21-beta27\.apk"/)
  assert.match(baseline.run || '', /CODE39_ROLLBACK_SOURCE_VERIFIED=YES/)
  assert.match(baseline.run || '', /versionCode == 39/)
  assert.match(baseline.run || '', /verify-android-apk-signature\.mjs/)
  const allRuns = workflow.jobs.configure.steps.map(step => step.run || '').join('\n')
  assert.match(allRuns, /ANDROID_BETA27_ARTIFACT_PIN_B64/)
  assert.match(allRuns, /expected_version_code=40/)
  assert.match(allRuns, /LIVE_BETA27_DOWNLOAD=VERIFIED/)
  assert.match(allRuns, /expectedCode === '40' \? '1\.0\.0-beta\.27'/)
  assert.match(allRuns, /flock -n/)
  const metadata = read('.github/workflows/configure-android-version.yml')
  assert.match(metadata, /- beta27/)
  assert.match(metadata, /BETA27_OBJECT_KEY_MISMATCH/)
  const script = read('scripts/update-android-version-env.mjs')
  assert.match(script, /BETA27_CODE39_CAS_BASELINE_REQUIRED/)
  assert.match(script, /BETA27_ARTIFACT_PIN_NOT_READY/)
})

test('Beta28 metadata publication is pin-driven, keeps code40 CAS, and verifies the live download', () => {
  const workflow = parse(read('.github/workflows/configure-android-version.yml')) as { concurrency: { group: string }; jobs: { configure: { steps: Array<{ if?: string; id?: string; run?: string }> } } }
  assert.equal(workflow.concurrency.group, 'production-deploy')
  const baseline = workflow.jobs.configure.steps.find(step => step.id === 'beta28-baseline')
  assert.ok(baseline)
  assert.equal(baseline.if, "inputs.release_candidate == 'beta28' && inputs.verify_only != true")
  assert.match(baseline.run || '', /verify_apk.*41.*1\.0\.0-beta\.28/)
  assert.match(baseline.run || '', /beta28_apk="\$\{RUNNER_TEMP\}\/ecfc-beta21-beta28\.apk"/)
  assert.match(baseline.run || '', /CODE40_ROLLBACK_SOURCE_VERIFIED=YES/)
  assert.match(baseline.run || '', /versionCode == 40/)
  assert.match(baseline.run || '', /verify-android-apk-signature\.mjs/)
  const allRuns = workflow.jobs.configure.steps.map(step => step.run || '').join('\n')
  assert.match(allRuns, /ANDROID_BETA28_ARTIFACT_PIN_B64/)
  assert.match(allRuns, /expected_version_code=41/)
  assert.match(allRuns, /\^\(23\|24\|25\|26\|27\|28\|29\|30\|31\|32\|33\|34\|35\|36\|37\|39\|40\|41\|42\|43\|44\|45\|46\|47\|48\|49\|50\|51\|52\|53\|54\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)\$/)
  assert.match(allRuns, /LIVE_BETA28_DOWNLOAD=VERIFIED/)
  assert.match(allRuns, /expectedCode === '41' \? '1\.0\.0-beta\.28'/)
  assert.match(allRuns, /flock -n/)
  // Historical pin values are frozen in update-android-version-env.test.ts; the
  // working candidate file tracks only the next release (now beta.29).
  const metadata = read('.github/workflows/configure-android-version.yml')
  assert.match(metadata, /- beta28/)
  assert.match(metadata, /BETA28_OBJECT_KEY_MISMATCH/)
  const script = read('scripts/update-android-version-env.mjs')
  assert.match(script, /BETA28_CODE40_CAS_BASELINE_REQUIRED/)
  assert.match(script, /BETA28_ARTIFACT_PIN_NOT_READY/)
})

test('Beta29 metadata publication is pin-driven, keeps code41 CAS, and verifies the live download', () => {
  const workflow = parse(read('.github/workflows/configure-android-version.yml')) as { concurrency: { group: string }; jobs: { configure: { steps: Array<{ if?: string; id?: string; run?: string }> } } }
  assert.equal(workflow.concurrency.group, 'production-deploy')
  const baseline = workflow.jobs.configure.steps.find(step => step.id === 'beta29-baseline')
  assert.ok(baseline)
  assert.equal(baseline.if, "inputs.release_candidate == 'beta29' && inputs.verify_only != true")
  assert.match(baseline.run || '', /verify_apk.*42.*1\.0\.0-beta\.29/)
  assert.match(baseline.run || '', /beta29_apk="\$\{RUNNER_TEMP\}\/ecfc-beta21-beta29\.apk"/)
  assert.match(baseline.run || '', /CODE41_ROLLBACK_SOURCE_VERIFIED=YES/)
  assert.match(baseline.run || '', /versionCode == 41/)
  assert.match(baseline.run || '', /verify-android-apk-signature\.mjs/)
  const allRuns = workflow.jobs.configure.steps.map(step => step.run || '').join('\n')
  assert.match(allRuns, /ANDROID_BETA29_ARTIFACT_PIN_B64/)
  assert.match(allRuns, /expected_version_code=42/)
  assert.match(allRuns, /LIVE_BETA29_DOWNLOAD=VERIFIED/)
  assert.match(allRuns, /expectedCode === '42' \? '1\.0\.0-beta\.29'/)
  assert.match(allRuns, /flock -n/)
  const pin = JSON.parse(read('tests/fixtures/android-beta29-published.json'))
  assert.equal(pin.versionCode, 42)
  assert.equal(pin.versionName, '1.0.0-beta.29')
  assert.equal(pin.rollback.versionCode, 41)
  assert.match(pin.rollback.objectKey, /^android\/releases\/ECFC-1\.0\.0-beta\.28-internal-code41-[0-9a-f]{40}-run\d+-attempt1\.apk$/)
  const metadata = read('.github/workflows/configure-android-version.yml')
  assert.match(metadata, /- beta29/)
  assert.match(metadata, /BETA29_OBJECT_KEY_MISMATCH/)
  const script = read('scripts/update-android-version-env.mjs')
  assert.match(script, /BETA29_CODE41_CAS_BASELINE_REQUIRED/)
  assert.match(script, /BETA29_ARTIFACT_PIN_NOT_READY/)
})

test('internal-beta publisher isolates its cache from interactive-user package ACLs', () => {
  const stage = parse(read('.github/workflows/publish-android-rc11.yml')) as { jobs: Record<string, { steps: Array<{ run?: string }> }> }
  const installs = stage.jobs.internal_beta.steps.filter(step => step.run?.includes('pnpm install'))
  assert.equal(installs.length, 1)
  assert.match(installs[0].run || '', /--prod --frozen-lockfile --ignore-scripts/)
  assert.ok(installs[0].run?.includes('--store-dir "$env:RUNNER_TEMP/internal-beta-pnpm-store-$env:GITHUB_RUN_ID-$env:GITHUB_RUN_ATTEMPT"'))
})

test('internal-beta publishing reads the UTF-8 release pin explicitly', () => {
  const workflow = read('.github/workflows/publish-android-rc11.yml')
  assert.match(workflow, /Get-Content -LiteralPath scripts\/android-internal-beta\.json -Raw -Encoding UTF8 \| ConvertFrom-Json/)
  assert.doesNotMatch(workflow, /Get-Content scripts\/android-internal-beta\.json -Raw \| ConvertFrom-Json/)
})

test('Beta30 protects the previous release and verifies the immutable live APK', () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  assert.match(workflow, /id: beta30-baseline/)
  assert.match(workflow, /versionCode == 42/)
  assert.match(workflow, /CODE42_ROLLBACK_SOURCE_VERIFIED=YES/)
  assert.match(workflow, /CODE42_ROLLBACK_SOURCE_NOT_VERIFIED/)
  assert.match(workflow, /ANDROID_BETA30_ARTIFACT_PIN_B64/)
  assert.match(workflow, /LIVE_BETA30_SHA256_MISMATCH/)
  assert.match(workflow, /LIVE_BETA30_DOWNLOAD=VERIFIED/)
  assert.match(workflow, /EXPECTED_VERSION_CODE[^\n]*=~[^\n]*\|42\|43\|44\|45\|46\|47\|48\|49\|50\|51\|52\|53\|54\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)/)
})

test('Beta31 protects the previous release and verifies the immutable live APK', () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  assert.match(workflow, /: expectedCode === '44' \? '1\.0\.0-beta\.31'/)
  assert.match(workflow, /id: beta31-baseline/)
  assert.match(workflow, /versionCode == 43/)
  assert.match(workflow, /CODE43_ROLLBACK_SOURCE_VERIFIED=YES/)
  assert.match(workflow, /CODE43_ROLLBACK_SOURCE_NOT_VERIFIED/)
  assert.match(workflow, /ANDROID_BETA31_ARTIFACT_PIN_B64/)
  assert.match(workflow, /LIVE_BETA31_SHA256_MISMATCH/)
  assert.match(workflow, /LIVE_BETA31_DOWNLOAD=VERIFIED/)
  assert.match(workflow, /EXPECTED_VERSION_CODE[^\n]*=~[^\n]*\|43\|44\|45\|46\|47\|48\|49\|50\|51\|52\|53\|54\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)/)
})

test('Beta32 protects the previous release and verifies the immutable live APK', () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  assert.match(workflow, /: expectedCode === '45' \? '1\.0\.0-beta\.32'/)
  assert.match(workflow, /id: beta32-baseline/)
  assert.match(workflow, /versionCode == 44/)
  assert.match(workflow, /CODE44_ROLLBACK_SOURCE_VERIFIED=YES/)
  assert.match(workflow, /CODE44_ROLLBACK_SOURCE_NOT_VERIFIED/)
  assert.match(workflow, /ANDROID_BETA32_ARTIFACT_PIN_B64/)
  assert.match(workflow, /LIVE_BETA32_SHA256_MISMATCH/)
  assert.match(workflow, /LIVE_BETA32_DOWNLOAD=VERIFIED/)
  assert.match(workflow, /EXPECTED_VERSION_CODE[^\n]*=~[^\n]*\|44\|45\|46\|47\|48\|49\|50\|51\|52\|53\|54\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)/)
})

test('Beta33 protects the previous release and verifies the immutable live APK', () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  assert.match(workflow, /: expectedCode === '46' \? '1\.0\.0-beta\.33'/)
  assert.match(workflow, /id: beta33-baseline/)
  assert.match(workflow, /versionCode == 45/)
  assert.match(workflow, /CODE45_ROLLBACK_SOURCE_VERIFIED=YES/)
  assert.match(workflow, /CODE45_ROLLBACK_SOURCE_NOT_VERIFIED/)
  assert.match(workflow, /ANDROID_BETA33_ARTIFACT_PIN_B64/)
  assert.match(workflow, /LIVE_BETA33_SHA256_MISMATCH/)
  assert.match(workflow, /LIVE_BETA33_DOWNLOAD=VERIFIED/)
  assert.match(workflow, /EXPECTED_VERSION_CODE[^\n]*=~[^\n]*\|45\|46\|47\|48\|49\|50\|51\|52\|53\|54\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)/)
})

test('Beta34 protects the previous release and verifies the immutable live APK', () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  assert.match(workflow, /: expectedCode === '47' \? '1\.0\.0-beta\.34'/)
  assert.match(workflow, /id: beta34-baseline/)
  assert.match(workflow, /versionCode == 46/)
  assert.match(workflow, /CODE46_ROLLBACK_SOURCE_VERIFIED=YES/)
  assert.match(workflow, /CODE46_ROLLBACK_SOURCE_NOT_VERIFIED/)
  assert.match(workflow, /ANDROID_BETA34_ARTIFACT_PIN_B64/)
  assert.match(workflow, /LIVE_BETA34_SHA256_MISMATCH/)
  assert.match(workflow, /LIVE_BETA34_DOWNLOAD=VERIFIED/)
  assert.match(workflow, /EXPECTED_VERSION_CODE[^\n]*=~[^\n]*\|46\|47\|48\|49\|50\|51\|52\|53\|54\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)/)
})

test('Beta35 protects the previous release and verifies the immutable live APK', () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  assert.match(workflow, /expectedCode === '48' \? '1\.0\.0-beta\.35'/)
  assert.match(workflow, /id: beta35-baseline/)
  assert.match(workflow, /versionCode == 47/)
  assert.match(workflow, /CODE47_ROLLBACK_SOURCE_VERIFIED=YES/)
  assert.match(workflow, /CODE47_ROLLBACK_SOURCE_NOT_VERIFIED/)
  assert.match(workflow, /ANDROID_BETA35_ARTIFACT_PIN_B64/)
  assert.match(workflow, /LIVE_BETA35_SHA256_MISMATCH/)
  assert.match(workflow, /LIVE_BETA35_DOWNLOAD=VERIFIED/)
  assert.match(workflow, /EXPECTED_VERSION_CODE[^\n]*=~[^\n]*\|47\|48\|49\|50\|51\|52\|53\|54\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)/)
})
test('Beta36 protects the previous release and verifies the immutable live APK', () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  assert.match(workflow, /: expectedCode === '49' \? '1\.0\.0-beta\.36'/)
  assert.match(workflow, /id: beta36-baseline/)
  assert.match(workflow, /versionCode == 48/)
  assert.match(workflow, /CODE48_ROLLBACK_SOURCE_VERIFIED=YES/)
  assert.match(workflow, /CODE48_ROLLBACK_SOURCE_NOT_VERIFIED/)
  assert.match(workflow, /ANDROID_BETA36_ARTIFACT_PIN_B64/)
  assert.match(workflow, /LIVE_BETA36_SHA256_MISMATCH/)
  assert.match(workflow, /LIVE_BETA36_DOWNLOAD=VERIFIED/)
  assert.match(workflow, /EXPECTED_VERSION_CODE[^\n]*=~[^\n]*\|48\|49\|50\|51\|52\|53\|54\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)/)
})
test('Beta37 protects the previous release and verifies the immutable live APK', () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  assert.match(workflow, /expectedCode === '50' \? '1\.0\.0-beta\.37'/)
  assert.match(workflow, /id: beta37-baseline/)
  assert.match(workflow, /versionCode == 49/)
  assert.match(workflow, /CODE49_ROLLBACK_SOURCE_VERIFIED=YES/)
  assert.match(workflow, /CODE49_ROLLBACK_SOURCE_NOT_VERIFIED/)
  assert.match(workflow, /ANDROID_BETA37_ARTIFACT_PIN_B64/)
  assert.match(workflow, /LIVE_BETA37_SHA256_MISMATCH/)
  assert.match(workflow, /LIVE_BETA37_DOWNLOAD=VERIFIED/)
  assert.match(workflow, /EXPECTED_VERSION_CODE[^\n]*=~[^\n]*\|49\|50\|51\|52\|53\|54\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)/)
})
test('Beta38 protects the previous release and verifies the immutable live APK', () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  assert.match(workflow, /versionBody\.versionName === \(expectedCode === '59' \? '1\.0\.0-beta\.46' : expectedCode === '60' \? '1\.0\.0-beta\.47' : expectedCode === '61' \? '1\.0\.0-beta\.48' : expectedCode === '62' \? '1\.0\.0-beta\.49' : expectedCode === '63' \? '1\.0\.0-beta\.50' : expectedCode === '64' \? '1\.0\.0-beta\.51' : expectedCode === '65' \? '1\.0\.0-beta\.52' : expectedCode === '66' \? '1\.0\.0-beta\.53' : expectedCode === '67' \? '1\.0\.0-beta\.54' : expectedCode === '68' \? '1\.0\.0-beta\.55' : expectedCode === '69' \? '1\.0\.0-beta\.56' : expectedCode === '70' \? '1\.0\.0-beta\.57' : expectedCode === '71' \? '1\.0\.0-beta\.58' : expectedCode === '72' \? '1\.0\.0-beta\.59' : expectedCode === '58' \? '1\.0\.0-beta\.45' : expectedCode === '57' \? '1\.0\.0-beta\.44' : expectedCode === '56' \? '1\.0\.0-beta\.43' : expectedCode === '54' \? '1\.0\.0-beta\.41' : expectedCode === '53' \? '1\.0\.0-beta\.40' : expectedCode === '52' \? '1\.0\.0-beta\.39' : expectedCode === '51' \? '1\.0\.0-beta\.38'/)
  assert.match(workflow, /id: beta38-baseline/)
  assert.match(workflow, /versionCode == 50/)
  assert.match(workflow, /CODE50_ROLLBACK_SOURCE_VERIFIED=YES/)
  assert.match(workflow, /CODE50_ROLLBACK_SOURCE_NOT_VERIFIED/)
  assert.match(workflow, /ANDROID_BETA38_ARTIFACT_PIN_B64/)
  assert.match(workflow, /LIVE_BETA38_SHA256_MISMATCH/)
  assert.match(workflow, /LIVE_BETA38_DOWNLOAD=VERIFIED/)
  assert.match(workflow, /EXPECTED_VERSION_CODE[^\n]*=~[^\n]*\|50\|51\|52\|53\|54\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)/)
})
test('Beta39 protects the previous release and verifies the immutable live APK', () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  assert.match(workflow, /versionBody\.versionName === \(expectedCode === '59' \? '1\.0\.0-beta\.46' : expectedCode === '60' \? '1\.0\.0-beta\.47' : expectedCode === '61' \? '1\.0\.0-beta\.48' : expectedCode === '62' \? '1\.0\.0-beta\.49' : expectedCode === '63' \? '1\.0\.0-beta\.50' : expectedCode === '64' \? '1\.0\.0-beta\.51' : expectedCode === '65' \? '1\.0\.0-beta\.52' : expectedCode === '66' \? '1\.0\.0-beta\.53' : expectedCode === '67' \? '1\.0\.0-beta\.54' : expectedCode === '68' \? '1\.0\.0-beta\.55' : expectedCode === '69' \? '1\.0\.0-beta\.56' : expectedCode === '70' \? '1\.0\.0-beta\.57' : expectedCode === '71' \? '1\.0\.0-beta\.58' : expectedCode === '72' \? '1\.0\.0-beta\.59' : expectedCode === '58' \? '1\.0\.0-beta\.45' : expectedCode === '57' \? '1\.0\.0-beta\.44' : expectedCode === '56' \? '1\.0\.0-beta\.43' : expectedCode === '54' \? '1\.0\.0-beta\.41' : expectedCode === '53' \? '1\.0\.0-beta\.40' : expectedCode === '52' \? '1\.0\.0-beta\.39'/)
  assert.match(workflow, /id: beta39-baseline/)
  assert.match(workflow, /versionCode == 51/)
  assert.match(workflow, /CODE51_ROLLBACK_SOURCE_VERIFIED=YES/)
  assert.match(workflow, /CODE51_ROLLBACK_SOURCE_NOT_VERIFIED/)
  assert.match(workflow, /ANDROID_BETA39_ARTIFACT_PIN_B64/)
  assert.match(workflow, /LIVE_BETA39_SHA256_MISMATCH/)
  assert.match(workflow, /LIVE_BETA39_DOWNLOAD=VERIFIED/)
  assert.match(workflow, /EXPECTED_VERSION_CODE[^\n]*=~[^\n]*\|51\|52\|53\|54\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)/)
})
test('Beta40 protects the previous release and verifies the immutable live APK', () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  assert.match(workflow, /versionBody\.versionName === \(expectedCode === '59' \? '1\.0\.0-beta\.46' : expectedCode === '60' \? '1\.0\.0-beta\.47' : expectedCode === '61' \? '1\.0\.0-beta\.48' : expectedCode === '62' \? '1\.0\.0-beta\.49' : expectedCode === '63' \? '1\.0\.0-beta\.50' : expectedCode === '64' \? '1\.0\.0-beta\.51' : expectedCode === '65' \? '1\.0\.0-beta\.52' : expectedCode === '66' \? '1\.0\.0-beta\.53' : expectedCode === '67' \? '1\.0\.0-beta\.54' : expectedCode === '68' \? '1\.0\.0-beta\.55' : expectedCode === '69' \? '1\.0\.0-beta\.56' : expectedCode === '70' \? '1\.0\.0-beta\.57' : expectedCode === '71' \? '1\.0\.0-beta\.58' : expectedCode === '72' \? '1\.0\.0-beta\.59' : expectedCode === '58' \? '1\.0\.0-beta\.45' : expectedCode === '57' \? '1\.0\.0-beta\.44' : expectedCode === '56' \? '1\.0\.0-beta\.43' : expectedCode === '54' \? '1\.0\.0-beta\.41' : expectedCode === '53' \? '1\.0\.0-beta\.40'/)
  assert.match(workflow, /id: beta40-baseline/)
  assert.match(workflow, /versionCode == 52/)
  assert.match(workflow, /CODE52_ROLLBACK_SOURCE_VERIFIED=YES/)
  assert.match(workflow, /CODE52_ROLLBACK_SOURCE_NOT_VERIFIED/)
  assert.match(workflow, /ANDROID_BETA40_ARTIFACT_PIN_B64/)
  assert.match(workflow, /LIVE_BETA40_SHA256_MISMATCH/)
  assert.match(workflow, /LIVE_BETA40_DOWNLOAD=VERIFIED/)
  assert.match(workflow, /EXPECTED_VERSION_CODE[^\n]*=~[^\n]*\|52\|53\|54\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)/)
})
test('Windows publisher bounds registry concurrency without changing integrity or credentials', () => {
  const workflow = read('.github/workflows/publish-android-rc11.yml')
  const install = workflow.match(/name: Install locked publisher dependencies in a job-owned cache\n\s+if: inputs\.verify_existing_object_key == ''\n\s+run: ([^\n]+)/)?.[1]
  assert.ok(install)
  assert.match(install, /--prod --frozen-lockfile --ignore-scripts/)
  assert.match(install, /--store-dir "\$env:RUNNER_TEMP\/internal-beta-pnpm-store-\$env:GITHUB_RUN_ID-\$env:GITHUB_RUN_ATTEMPT"/)
  assert.match(install, /--network-concurrency=4 --fetch-timeout=180000 --fetch-retries=3/)
  assert.doesNotMatch(install, /strict-ssl=false|--no-frozen-lockfile|--force|--ignore-integrity/)
})
const releaseMainLookupContext = {
  apiUrl: 'https://api.github.com', repository: 'andkdiids/EasonFansClub', token: 'SYNTHETIC_TOKEN_MUST_NOT_LEAK',
  expectedSha: 'a'.repeat(40), ref: 'refs/heads/main',
}
const protectedMainLookupResponse = () => new Response(JSON.stringify({ name: 'main', protected: true, commit: { sha: 'a'.repeat(40) } }))

test('main lookup retries only transient HTTP failures and still verifies protected exact SHA', async () => {
  let calls = 0
  const actual = await verifyReleaseMainBranch({ ...releaseMainLookupContext, fetchImpl: async () => {
    calls += 1
    return calls === 1 ? new Response('', { status: 503 }) : protectedMainLookupResponse()
  } })
  assert.deepEqual(actual, { protected: true, sha: 'a'.repeat(40) })
  assert.equal(calls, 2)
})

test('main lookup retries transient connection loss but never logs raw errors or credentials', async () => {
  let calls = 0
  const actual = await verifyReleaseMainBranch({ ...releaseMainLookupContext, fetchImpl: async () => {
    calls += 1
    if (calls === 1) throw Object.assign(new Error(releaseMainLookupContext.token), { cause: { code: 'ECONNRESET' } })
    return protectedMainLookupResponse()
  } })
  assert.equal(actual.sha, 'a'.repeat(40))
  assert.equal(calls, 2)
})

test('main lookup does not retry authorization failures or weaken branch protection and SHA', async () => {
  for (const status of [401, 403, 404]) {
    let calls = 0
    await assert.rejects(verifyReleaseMainBranch({ ...releaseMainLookupContext, fetchImpl: async () => {
      calls += 1
      return new Response('', { status })
    } }), new RegExp(`MAIN_BRANCH_PROTECTION_LOOKUP_FAILED:HTTP_${status}`))
    assert.equal(calls, 1)
  }
  await assert.rejects(verifyReleaseMainBranch({ ...releaseMainLookupContext,
    fetchImpl: async () => new Response(JSON.stringify({ name: 'main', protected: false, commit: { sha: 'a'.repeat(40) } })),
  }), /MAIN_BRANCH_PROTECTION_REQUIRED/)
  await assert.rejects(verifyReleaseMainBranch({ ...releaseMainLookupContext,
    fetchImpl: async () => new Response(JSON.stringify({ name: 'main', protected: true, commit: { sha: 'b'.repeat(40) } })),
  }), /MAIN_BRANCH_MOVED_OR_SHA_INVALID/)
})

test('main lookup has at most three timeout attempts and does not leak raw exception messages', async () => {
  let calls = 0
  await assert.rejects(verifyReleaseMainBranch({ ...releaseMainLookupContext, fetchImpl: async () => {
    calls += 1
    throw new DOMException(releaseMainLookupContext.token, 'TimeoutError')
  } }), /^Error: MAIN_BRANCH_PROTECTION_LOOKUP_FAILED:TIMEOUT$/)
  assert.equal(calls, 3)
  await assert.rejects(verifyReleaseMainBranch({ ...releaseMainLookupContext, fetchImpl: async () => {
    throw Object.assign(new Error(releaseMainLookupContext.token), { cause: { code: 'SYNTHETIC_SECRET_CODE' } })
  } }), /^Error: MAIN_BRANCH_PROTECTION_LOOKUP_FAILED:NETWORK_ERROR$/)
})

test('main lookup reports TLS errors without disabling validation or repeatedly retrying', async () => {
  let calls = 0
  await assert.rejects(verifyReleaseMainBranch({ ...releaseMainLookupContext, fetchImpl: async () => {
    calls += 1
    throw Object.assign(new Error(releaseMainLookupContext.token), { cause: { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' } })
  } }), /^Error: MAIN_BRANCH_PROTECTION_LOOKUP_FAILED:UNABLE_TO_VERIFY_LEAF_SIGNATURE$/)
  assert.equal(calls, 1)
})

test('Windows publisher checks main before dependency installation and rechecks before COS writes', () => {
  const workflow = read('.github/workflows/publish-android-rc11.yml').split('\n  internal_beta:\n')[1]
  assert.ok(workflow)
  const early = workflow.indexOf('name: Check protected main before expensive publisher installation')
  const install = workflow.indexOf('name: Install locked publisher dependencies in a job-owned cache')
  const late = workflow.indexOf("if ($LASTEXITCODE -ne 0) { throw 'MAIN_VERIFICATION_FAILED' }")
  const publish = workflow.indexOf('publish-internal-beta')
  assert.ok(early >= 0 && early < install && install < late && late < publish)
  assert.equal((workflow.match(/node scripts\/assert-release-main\.mjs/g) || []).length, 2)
})
test('main lookup exposes only numeric rate-limit metadata and never response body or credentials', async () => {
  await assert.rejects(verifyReleaseMainBranch({ ...releaseMainLookupContext, fetchImpl: async () => new Response(releaseMainLookupContext.token, {
    status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1796706000' },
  }) }), /^Error: MAIN_BRANCH_PROTECTION_LOOKUP_FAILED:HTTP_403:RATE_LIMIT_REMAINING_0:RESET_1796706000$/)
  await assert.rejects(verifyReleaseMainBranch({ ...releaseMainLookupContext, fetchImpl: async () => new Response(releaseMainLookupContext.token, {
    status: 403, headers: { 'x-ratelimit-remaining': releaseMainLookupContext.token, 'x-ratelimit-reset': '1796706000' },
  }) }), /^Error: MAIN_BRANCH_PROTECTION_LOOKUP_FAILED:HTTP_403$/)
})
test('existing immutable internal beta recovery streams and hashes all bytes without COS credentials', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ecfc-existing-readback-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const bytes = Buffer.alloc(10_000_001, 7)
  const pin = { versionName: '1.0.0-beta.40', versionCode: 53, mobileCommit: 'a'.repeat(40),
    size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex').toUpperCase() }
  const key = `android/releases/ECFC-${pin.versionName}-internal-code53-${pin.mobileCommit}-run123-attempt1.apk`
  let requests = 0
  const fetchImpl: typeof fetch = async (url, options) => {
    requests += 1
    assert.equal(String(url), 'https://media.ecfc.fans/media/' + key)
    assert.equal(options?.redirect, 'error')
    assert.equal(options?.headers, undefined, 'public readback must not send a cloud token or authorization')
    return responseWithUrl(String(url), 200, {}, bytes)
  }
  const output = path.join(dir, 'verified.apk')
  const actual = await verifyInternalBetaObject({ pin, key, filePath: output, fetchImpl })
  assert.equal(actual.sha256, pin.sha256)
  assert.equal(actual.size, pin.size)
  assert.equal(createHash('sha256').update(await readFile(output)).digest('hex').toUpperCase(), pin.sha256)
  assert.equal(requests, 1)
  for (const bad of [key.replace('code53', 'code54'), key.replace(pin.mobileCommit, 'b'.repeat(40)), key + '/../escape', 'https://evil.invalid/a.apk']) {
    await assert.rejects(verifyInternalBetaObject({ pin, key: bad, filePath: path.join(dir, 'invalid.apk'), fetchImpl }), /INTERNAL_BETA_EXISTING_KEY_INVALID/)
  }
  assert.equal(requests, 1, 'invalid keys must never reach a network client')
  await assert.rejects(verifyInternalBetaObject({ pin: { ...pin, sha256: 'B'.repeat(64) }, key, filePath: path.join(dir, 'bad-hash.apk'), fetchImpl }), /APK_SHA256_MISMATCH/)
  await assert.rejects(verifyInternalBetaObject({ pin: { ...pin, size: bytes.length + 1 }, key, filePath: path.join(dir, 'bad-size.apk'), fetchImpl }), /APK_SIZE_MISMATCH/)
})

test('existing object recovery cannot invoke any upload job and always verifies downloaded signature', () => {
  const workflow = parse(read('.github/workflows/publish-android-rc11.yml')) as {
    jobs: Record<string, { if: string; steps: Array<{ name?: string; if?: string; uses?: string; run?: string }> }>
  }
  for (const name of ['ingress', 'cos']) assert.match(workflow.jobs[name].if, /inputs\.verify_existing_object_key == ''/)
  const steps = workflow.jobs.internal_beta.steps
  const dependencies = steps.find(s => s.name === 'Install locked publisher dependencies in a job-owned cache')
  assert.equal(dependencies?.if, "inputs.verify_existing_object_key == ''")
  const setup = steps.find(s => s.uses?.startsWith('pnpm/action-setup@'))
  assert.equal(setup?.if, "inputs.verify_existing_object_key == ''")
  const run = steps.find(s => s.name === 'Verify reviewed APK and publish immutable candidate')?.run || ''
  assert.match(run, /if \(\$env:INTERNAL_BETA_EXISTING_OBJECT_KEY\) \{\s+node scripts\/android-rc11-cos-publish\.mjs verify-internal-beta\s+\} else \{\s+node scripts\/android-rc11-cos-publish\.mjs publish-internal-beta/)
  assert.match(run, /CDN_APK_SIGNER_MISMATCH/)
  assert.match(run, /CDN_APK_VERSION_METADATA_MISMATCH/)
  const source = read('scripts/android-rc11-cos-publish.mjs')
  const recovery = source.split('export async function verifyInternalBetaObject')[1].split('async function publishReviewedBeta')[0]
  assert.doesNotMatch(recovery, /getCos\(|multipartUpload\(|putObject\(|uploadImmutableObject\(/)
  assert.match(source, /path\.join\(env\.RUNNER_TEMP \|\| os\.tmpdir\(\), `ecfc-\$\{expected\.sha256\}\.apk`\)/)
})


test('beta41 release keeps strict candidate pin, code53 rollback and explicit54 verification', () => {
  const workflow=read('.github/workflows/configure-android-version.yml')
  assert.match(workflow, /beta41\) expected_version_code=54/)
  assert.match(workflow, /expectedCode === '54' \? '1\.0\.0-beta\.41'/)
  assert.match(workflow, /ANDROID_BETA41_ARTIFACT_PIN_B64=%q/)
  assert.match(workflow, /steps\.beta41-baseline\.outputs\.CODE53_ROLLBACK_OBJECT_KEY/)
  assert.match(workflow, /Validate BETA41 signer and the immutable code53 rollback source/)
  assert.match(workflow, /LIVE_BETA41_DOWNLOAD=VERIFIED/)
})

test('beta43 release keeps strict candidate pin, code54 rollback and explicit56 verification', () => {
  const workflow=read('.github/workflows/configure-android-version.yml')
  assert.match(workflow, /beta43\) expected_version_code=56/)
  assert.match(workflow, /expectedCode === '56' \? '1\.0\.0-beta\.43'/)
  assert.match(workflow, /ANDROID_BETA43_ARTIFACT_PIN_B64=%q/)
  assert.match(workflow, /steps\.beta43-baseline\.outputs\.CODE54_ROLLBACK_OBJECT_KEY/)
  assert.match(workflow, /Validate BETA43 signer and the immutable code54 rollback source/)
  assert.match(workflow, /LIVE_BETA43_DOWNLOAD=VERIFIED/)
})

test('beta44 verify-only reload checks all persisted metadata before PM2 without another write', async () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  const parsed = parse(workflow) as { jobs: { configure: { steps: Array<{name: string; if?: string; run?: string}> } } }
  const steps = parsed.jobs.configure.steps
  const cas = steps.find(step => step.name === 'Update only Android version variables in production shared env')!
  assert.equal(cas.if, 'inputs.verify_only != true')
  const reload = steps.find(step => step.name === 'Reload only the web process and verify the active metadata')!
  assert.equal(reload.if, undefined)
  const run = reload.run!
  assert.match(run, /beta44\) expected_version_code=57/)
  assert.match(run, /EXPECTED_VERSION_CODE.*\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)\$/)
  assert.ok(run.indexOf('BETA44_PERSISTED_METADATA=VERIFIED') < run.indexOf('pm2 reload easonfansclub --update-env'))
  assert.match(run, /flock -n/)
  const check = run.match(/<<'PERSISTED'\n([\s\S]*?)\nPERSISTED/)?.[1]
  assert.ok(check)
  const pin = JSON.parse(read('scripts/android-beta44-release-pin.json'))
  const objectKey = 'android/releases/ECFC-1.0.0-beta.44-internal-code57-' + pin.mobileCommit + '-run123-attempt1.apk'
  const fixture = {ANDROID_VERSION_NAME: pin.versionName, ANDROID_VERSION_CODE: String(pin.versionCode), ANDROID_MINIMUM_VERSION_CODE: '19', ANDROID_FORCE_UPDATE: 'false', ANDROID_APK_COS_KEY: objectKey, ANDROID_APK_SHA256: pin.sha256, ANDROID_APK_SIZE: String(pin.size), ANDROID_RELEASE_NOTES: JSON.stringify(pin.releaseNotes), ANDROID_PUBLISHED_AT: '2026-12-22T23:05:58Z'}
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ecfc-beta44-resume-'))
  try {
    const envPath = path.join(temp, 'fixture.env')
    const { writeFile } = await import('node:fs/promises')
    const execute = async (values: Record<string,string>) => {
      const body = Object.entries({...values, PRIVATE_QA_VALUE: 'not-for-logs'}).map(([key,value]) => key + "='" + value + "'").join('\n')
      await writeFile(envPath, body)
      const result = spawnSync(process.execPath, ['-',process.cwd(),envPath,objectKey,pin.sha256,String(pin.size),Buffer.from(JSON.stringify(pin.releaseNotes)).toString('base64')], { input:check,encoding:'utf8' })
      assert.equal((await readFile(envPath,'utf8')), body)
      assert.doesNotMatch(result.stdout + result.stderr,/not-for-logs/)
      return result
    }
    const good = await execute(fixture)
    assert.equal(good.status,0,good.stderr)
    assert.match(good.stdout,/BETA44_PERSISTED_METADATA=VERIFIED/)
    for (const key of Object.keys(fixture)) {
      const bad = await execute({...fixture,[key]:'invalid'})
      assert.notEqual(bad.status,0,key)
      assert.match(bad.stderr,new RegExp('BETA44_PERSISTED_METADATA_MISMATCH:'+key))
      assert.doesNotMatch(bad.stdout,/BETA44_PERSISTED_METADATA=VERIFIED/)
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})

test('beta45 verify-only reload checks all persisted metadata before PM2 without another write', async () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  const parsed = parse(workflow) as { jobs: { configure: { steps: Array<{name: string; if?: string; run?: string}> } } }
  const steps = parsed.jobs.configure.steps
  const cas = steps.find(step => step.name === 'Update only Android version variables in production shared env')!
  assert.equal(cas.if, 'inputs.verify_only != true')
  const reload = steps.find(step => step.name === 'Reload only the web process and verify the active metadata')!
  assert.equal(reload.if, undefined)
  const run = reload.run!
  assert.match(run, /beta45\) expected_version_code=58/)
  assert.match(run, /EXPECTED_VERSION_CODE.*\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)\$/)
  assert.ok(run.indexOf('BETA45_PERSISTED_METADATA=VERIFIED') < run.indexOf('pm2 reload easonfansclub --update-env'))
  assert.match(run, /flock -n/)
  const check = [...run.matchAll(/<<'PERSISTED'\n([\s\S]*?)\nPERSISTED/g)].find(match => match[1].includes('BETA45_PERSISTED_METADATA=VERIFIED'))?.[1]
  assert.ok(check)
  const pin = { versionName:'1.0.0-beta.45', versionCode:58, mobileCommit:'1'.repeat(40), sha256:'C'.repeat(64), size:186000000, releaseNotes:['a','b','c','d','e','Beta.45 \u5185\u6d4b\u7248\u672c'] }
  const objectKey = 'android/releases/ECFC-1.0.0-beta.45-internal-code58-' + pin.mobileCommit + '-run123-attempt1.apk'
  const fixture = {ANDROID_VERSION_NAME: pin.versionName, ANDROID_VERSION_CODE: String(pin.versionCode), ANDROID_MINIMUM_VERSION_CODE: '19', ANDROID_FORCE_UPDATE: 'false', ANDROID_APK_COS_KEY: objectKey, ANDROID_APK_SHA256: pin.sha256, ANDROID_APK_SIZE: String(pin.size), ANDROID_RELEASE_NOTES: JSON.stringify(pin.releaseNotes), ANDROID_PUBLISHED_AT: '2026-12-22T23:05:58Z'}
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ecfc-beta45-resume-'))
  try {
    const envPath = path.join(temp, 'fixture.env')
    const { writeFile } = await import('node:fs/promises')
    const execute = async (values: Record<string,string>) => {
      const body = Object.entries({...values, PRIVATE_QA_VALUE: 'not-for-logs'}).map(([key,value]) => key + "='" + value + "'").join('\n')
      await writeFile(envPath, body)
      const result = spawnSync(process.execPath, ['-',process.cwd(),envPath,objectKey,pin.sha256,String(pin.size),Buffer.from(JSON.stringify(pin.releaseNotes)).toString('base64')], { input:check,encoding:'utf8' })
      assert.equal((await readFile(envPath,'utf8')), body)
      assert.doesNotMatch(result.stdout + result.stderr,/not-for-logs/)
      return result
    }
    const good = await execute(fixture)
    assert.equal(good.status,0,good.stderr)
    assert.match(good.stdout,/BETA45_PERSISTED_METADATA=VERIFIED/)
    for (const key of Object.keys(fixture)) {
      const bad = await execute({...fixture,[key]:'invalid'})
      assert.notEqual(bad.status,0,key)
      assert.match(bad.stderr,new RegExp('BETA45_PERSISTED_METADATA_MISMATCH:'+key))
      assert.doesNotMatch(bad.stdout,/BETA45_PERSISTED_METADATA=VERIFIED/)
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})

test('beta46 verify-only reload checks all persisted metadata before PM2 without another write', async () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  const parsed = parse(workflow) as { jobs: { configure: { steps: Array<{name: string; if?: string; run?: string}> } } }
  const steps = parsed.jobs.configure.steps
  const cas = steps.find(step => step.name === 'Update only Android version variables in production shared env')!
  assert.equal(cas.if, 'inputs.verify_only != true')
  const reload = steps.find(step => step.name === 'Reload only the web process and verify the active metadata')!
  assert.equal(reload.if, undefined)
  const run = reload.run!
  assert.match(run, /beta46\) expected_version_code=59/)
  assert.match(run, /EXPECTED_VERSION_CODE.*\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)\$/)
  assert.ok(run.indexOf('BETA46_PERSISTED_METADATA=VERIFIED') < run.indexOf('pm2 reload easonfansclub --update-env'))
  assert.match(run, /flock -n/)
  const check = [...run.matchAll(/<<'PERSISTED'\n([\s\S]*?)\nPERSISTED/g)].find(match => match[1].includes('BETA46_PERSISTED_METADATA=VERIFIED'))?.[1]
  assert.ok(check)
  const pin = { versionName:'1.0.0-beta.46', versionCode:59, mobileCommit:'1'.repeat(40), sha256:'C'.repeat(64), size:186000000, releaseNotes:['a','b','c','d','e','Beta.46 \u5185\u6d4b\u7248\u672c'] }
  const objectKey = 'android/releases/ECFC-1.0.0-beta.46-internal-code59-' + pin.mobileCommit + '-run123-attempt1.apk'
  const fixture = {ANDROID_VERSION_NAME: pin.versionName, ANDROID_VERSION_CODE: String(pin.versionCode), ANDROID_MINIMUM_VERSION_CODE: '19', ANDROID_FORCE_UPDATE: 'false', ANDROID_APK_COS_KEY: objectKey, ANDROID_APK_SHA256: pin.sha256, ANDROID_APK_SIZE: String(pin.size), ANDROID_RELEASE_NOTES: JSON.stringify(pin.releaseNotes), ANDROID_PUBLISHED_AT: '2026-12-22T23:05:59Z'}
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ecfc-beta46-resume-'))
  try {
    const envPath = path.join(temp, 'fixture.env')
    const { writeFile } = await import('node:fs/promises')
    const execute = async (values: Record<string,string>) => {
      const body = Object.entries({...values, PRIVATE_QA_VALUE: 'not-for-logs'}).map(([key,value]) => key + "='" + value + "'").join('\n')
      await writeFile(envPath, body)
      const result = spawnSync(process.execPath, ['-',process.cwd(),envPath,objectKey,pin.sha256,String(pin.size),Buffer.from(JSON.stringify(pin.releaseNotes)).toString('base64')], { input:check,encoding:'utf8' })
      assert.equal((await readFile(envPath,'utf8')), body)
      assert.doesNotMatch(result.stdout + result.stderr,/not-for-logs/)
      return result
    }
    const good = await execute(fixture)
    assert.equal(good.status,0,good.stderr)
    assert.match(good.stdout,/BETA46_PERSISTED_METADATA=VERIFIED/)
    for (const key of Object.keys(fixture)) {
      const bad = await execute({...fixture,[key]:'invalid'})
      assert.notEqual(bad.status,0,key)
      assert.match(bad.stderr,new RegExp('BETA46_PERSISTED_METADATA_MISMATCH:'+key))
      assert.doesNotMatch(bad.stdout,/BETA46_PERSISTED_METADATA=VERIFIED/)
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})

test('beta47 verify-only reload checks all persisted metadata before PM2 without another write', async () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  const parsed = parse(workflow) as { jobs: { configure: { steps: Array<{name: string; if?: string; run?: string}> } } }
  const steps = parsed.jobs.configure.steps
  const cas = steps.find(step => step.name === 'Update only Android version variables in production shared env')!
  assert.equal(cas.if, 'inputs.verify_only != true')
  const reload = steps.find(step => step.name === 'Reload only the web process and verify the active metadata')!
  assert.equal(reload.if, undefined)
  const run = reload.run!
  assert.match(run, /beta47\) expected_version_code=60/)
  assert.match(run, /EXPECTED_VERSION_CODE.*\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)\$/)
  assert.ok(run.indexOf('BETA47_PERSISTED_METADATA=VERIFIED') < run.indexOf('pm2 reload easonfansclub --update-env'))
  assert.match(run, /flock -n/)
  const check = [...run.matchAll(/<<'PERSISTED'\n([\s\S]*?)\nPERSISTED/g)].find(match => match[1].includes('BETA47_PERSISTED_METADATA=VERIFIED'))?.[1]
  assert.ok(check)
  const pin = { versionName:'1.0.0-beta.47', versionCode:60, mobileCommit:'1'.repeat(40), sha256:'C'.repeat(64), size:186000000, releaseNotes:['a','b','c','d','e','Beta.47 \u5185\u6d4b\u7248\u672c'] }
  const objectKey = 'android/releases/ECFC-1.0.0-beta.47-internal-code60-' + pin.mobileCommit + '-run123-attempt1.apk'
  const fixture = {ANDROID_VERSION_NAME: pin.versionName, ANDROID_VERSION_CODE: String(pin.versionCode), ANDROID_MINIMUM_VERSION_CODE: '19', ANDROID_FORCE_UPDATE: 'false', ANDROID_APK_COS_KEY: objectKey, ANDROID_APK_SHA256: pin.sha256, ANDROID_APK_SIZE: String(pin.size), ANDROID_RELEASE_NOTES: JSON.stringify(pin.releaseNotes), ANDROID_PUBLISHED_AT: '2026-12-22T23:06:00Z'}
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ecfc-beta47-resume-'))
  try {
    const envPath = path.join(temp, 'fixture.env')
    const { writeFile } = await import('node:fs/promises')
    const execute = async (values: Record<string,string>) => {
      const body = Object.entries({...values, PRIVATE_QA_VALUE: 'not-for-logs'}).map(([key,value]) => key + "='" + value + "'").join('\n')
      await writeFile(envPath, body)
      const result = spawnSync(process.execPath, ['-',process.cwd(),envPath,objectKey,pin.sha256,String(pin.size),Buffer.from(JSON.stringify(pin.releaseNotes)).toString('base64')], { input:check,encoding:'utf8' })
      assert.equal((await readFile(envPath,'utf8')), body)
      assert.doesNotMatch(result.stdout + result.stderr,/not-for-logs/)
      return result
    }
    const good = await execute(fixture)
    assert.equal(good.status,0,good.stderr)
    assert.match(good.stdout,/BETA47_PERSISTED_METADATA=VERIFIED/)
    for (const key of Object.keys(fixture)) {
      const bad = await execute({...fixture,[key]:'invalid'})
      assert.notEqual(bad.status,0,key)
      assert.match(bad.stderr,new RegExp('BETA47_PERSISTED_METADATA_MISMATCH:'+key))
      assert.doesNotMatch(bad.stdout,/BETA47_PERSISTED_METADATA=VERIFIED/)
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})

test('beta48 verify-only reload checks all persisted metadata before PM2 without another write', async () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  const parsed = parse(workflow) as { jobs: { configure: { steps: Array<{name: string; if?: string; run?: string}> } } }
  const steps = parsed.jobs.configure.steps
  const cas = steps.find(step => step.name === 'Update only Android version variables in production shared env')!
  assert.equal(cas.if, 'inputs.verify_only != true')
  const reload = steps.find(step => step.name === 'Reload only the web process and verify the active metadata')!
  assert.equal(reload.if, undefined)
  const run = reload.run!
  assert.match(run, /beta48\) expected_version_code=61/)
  assert.match(run, /EXPECTED_VERSION_CODE.*\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)\$/)
  assert.ok(run.indexOf('BETA48_PERSISTED_METADATA=VERIFIED') < run.indexOf('pm2 reload easonfansclub --update-env'))
  assert.match(run, /flock -n/)
  const check = [...run.matchAll(/<<'PERSISTED'\n([\s\S]*?)\nPERSISTED/g)].find(match => match[1].includes('BETA48_PERSISTED_METADATA=VERIFIED'))?.[1]
  assert.ok(check)
  const pin = { versionName:'1.0.0-beta.48', versionCode:61, mobileCommit:'1'.repeat(40), sha256:'C'.repeat(64), size:186000000, releaseNotes:['a','b','c','d','e','Beta.48 \u5185\u6d4b\u7248\u672c'] }
  const objectKey = 'android/releases/ECFC-1.0.0-beta.48-internal-code61-' + pin.mobileCommit + '-run123-attempt1.apk'
  const fixture = {ANDROID_VERSION_NAME: pin.versionName, ANDROID_VERSION_CODE: String(pin.versionCode), ANDROID_MINIMUM_VERSION_CODE: '19', ANDROID_FORCE_UPDATE: 'false', ANDROID_APK_COS_KEY: objectKey, ANDROID_APK_SHA256: pin.sha256, ANDROID_APK_SIZE: String(pin.size), ANDROID_RELEASE_NOTES: JSON.stringify(pin.releaseNotes), ANDROID_PUBLISHED_AT: '2026-12-22T23:06:00Z'}
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ecfc-beta48-resume-'))
  try {
    const envPath = path.join(temp, 'fixture.env')
    const { writeFile } = await import('node:fs/promises')
    const execute = async (values: Record<string,string>) => {
      const body = Object.entries({...values, PRIVATE_QA_VALUE: 'not-for-logs'}).map(([key,value]) => key + "='" + value + "'").join('\n')
      await writeFile(envPath, body)
      const result = spawnSync(process.execPath, ['-',process.cwd(),envPath,objectKey,pin.sha256,String(pin.size),Buffer.from(JSON.stringify(pin.releaseNotes)).toString('base64')], { input:check,encoding:'utf8' })
      assert.equal((await readFile(envPath,'utf8')), body)
      assert.doesNotMatch(result.stdout + result.stderr,/not-for-logs/)
      return result
    }
    const good = await execute(fixture)
    assert.equal(good.status,0,good.stderr)
    assert.match(good.stdout,/BETA48_PERSISTED_METADATA=VERIFIED/)
    for (const key of Object.keys(fixture)) {
      const bad = await execute({...fixture,[key]:'invalid'})
      assert.notEqual(bad.status,0,key)
      assert.match(bad.stderr,new RegExp('BETA48_PERSISTED_METADATA_MISMATCH:'+key))
      assert.doesNotMatch(bad.stdout,/BETA48_PERSISTED_METADATA=VERIFIED/)
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})

test('beta49 verify-only reload checks all persisted metadata before PM2 without another write', async () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  const parsed = parse(workflow) as { jobs: { configure: { steps: Array<{name: string; if?: string; run?: string}> } } }
  const steps = parsed.jobs.configure.steps
  const cas = steps.find(step => step.name === 'Update only Android version variables in production shared env')!
  assert.equal(cas.if, 'inputs.verify_only != true')
  const reload = steps.find(step => step.name === 'Reload only the web process and verify the active metadata')!
  assert.equal(reload.if, undefined)
  const run = reload.run!
  assert.match(run, /beta49\) expected_version_code=62/)
  assert.match(run, /EXPECTED_VERSION_CODE.*\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)\$/)
  assert.ok(run.indexOf('BETA49_PERSISTED_METADATA=VERIFIED') < run.indexOf('pm2 reload easonfansclub --update-env'))
  assert.match(run, /flock -n/)
  const check = [...run.matchAll(/<<'PERSISTED'\n([\s\S]*?)\nPERSISTED/g)].find(match => match[1].includes('BETA49_PERSISTED_METADATA=VERIFIED'))?.[1]
  assert.ok(check)
  const pin = { versionName:'1.0.0-beta.49', versionCode:62, mobileCommit:'1'.repeat(40), sha256:'C'.repeat(64), size:186000000, releaseNotes:['a','b','c','d','e','Beta.49 \u5185\u6d4b\u7248\u672c'] }
  const objectKey = 'android/releases/ECFC-1.0.0-beta.49-internal-code62-' + pin.mobileCommit + '-run123-attempt1.apk'
  const fixture = {ANDROID_VERSION_NAME: pin.versionName, ANDROID_VERSION_CODE: String(pin.versionCode), ANDROID_MINIMUM_VERSION_CODE: '19', ANDROID_FORCE_UPDATE: 'false', ANDROID_APK_COS_KEY: objectKey, ANDROID_APK_SHA256: pin.sha256, ANDROID_APK_SIZE: String(pin.size), ANDROID_RELEASE_NOTES: JSON.stringify(pin.releaseNotes), ANDROID_PUBLISHED_AT: '2026-12-22T23:06:00Z'}
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ecfc-beta49-resume-'))
  try {
    const envPath = path.join(temp, 'fixture.env')
    const { writeFile } = await import('node:fs/promises')
    const execute = async (values: Record<string,string>) => {
      const body = Object.entries({...values, PRIVATE_QA_VALUE: 'not-for-logs'}).map(([key,value]) => key + "='" + value + "'").join('\n')
      await writeFile(envPath, body)
      const result = spawnSync(process.execPath, ['-',process.cwd(),envPath,objectKey,pin.sha256,String(pin.size),Buffer.from(JSON.stringify(pin.releaseNotes)).toString('base64')], { input:check,encoding:'utf8' })
      assert.equal((await readFile(envPath,'utf8')), body)
      assert.doesNotMatch(result.stdout + result.stderr,/not-for-logs/)
      return result
    }
    const good = await execute(fixture)
    assert.equal(good.status,0,good.stderr)
    assert.match(good.stdout,/BETA49_PERSISTED_METADATA=VERIFIED/)
    for (const key of Object.keys(fixture)) {
      const bad = await execute({...fixture,[key]:'invalid'})
      assert.notEqual(bad.status,0,key)
      assert.match(bad.stderr,new RegExp('BETA49_PERSISTED_METADATA_MISMATCH:'+key))
      assert.doesNotMatch(bad.stdout,/BETA49_PERSISTED_METADATA=VERIFIED/)
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})

test('beta50 verify-only reload checks all persisted metadata before PM2 without another write', async () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  const parsed = parse(workflow) as { jobs: { configure: { steps: Array<{name: string; if?: string; run?: string}> } } }
  const steps = parsed.jobs.configure.steps
  const cas = steps.find(step => step.name === 'Update only Android version variables in production shared env')!
  assert.equal(cas.if, 'inputs.verify_only != true')
  const reload = steps.find(step => step.name === 'Reload only the web process and verify the active metadata')!
  assert.equal(reload.if, undefined)
  const run = reload.run!
  assert.match(run, /beta50\) expected_version_code=63/)
  assert.match(run, /EXPECTED_VERSION_CODE.*\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)\$/)
  assert.ok(run.indexOf('BETA50_PERSISTED_METADATA=VERIFIED') < run.indexOf('pm2 reload easonfansclub --update-env'))
  assert.match(run, /flock -n/)
  const check = [...run.matchAll(/<<'PERSISTED'\n([\s\S]*?)\nPERSISTED/g)].find(match => match[1].includes('BETA50_PERSISTED_METADATA=VERIFIED'))?.[1]
  assert.ok(check)
  const pin = { versionName:'1.0.0-beta.50', versionCode:63, mobileCommit:'1'.repeat(40), sha256:'C'.repeat(64), size:186000000, releaseNotes:['a','b','c','d','e','Beta.50 \u5185\u6d4b\u7248\u672c'] }
  const objectKey = 'android/releases/ECFC-1.0.0-beta.50-internal-code63-' + pin.mobileCommit + '-run123-attempt1.apk'
  const fixture = {ANDROID_VERSION_NAME: pin.versionName, ANDROID_VERSION_CODE: String(pin.versionCode), ANDROID_MINIMUM_VERSION_CODE: '19', ANDROID_FORCE_UPDATE: 'false', ANDROID_APK_COS_KEY: objectKey, ANDROID_APK_SHA256: pin.sha256, ANDROID_APK_SIZE: String(pin.size), ANDROID_RELEASE_NOTES: JSON.stringify(pin.releaseNotes), ANDROID_PUBLISHED_AT: '2026-12-22T23:06:00Z'}
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ecfc-beta50-resume-'))
  try {
    const envPath = path.join(temp, 'fixture.env')
    const { writeFile } = await import('node:fs/promises')
    const execute = async (values: Record<string,string>) => {
      const body = Object.entries({...values, PRIVATE_QA_VALUE: 'not-for-logs'}).map(([key,value]) => key + "='" + value + "'").join('\n')
      await writeFile(envPath, body)
      const result = spawnSync(process.execPath, ['-',process.cwd(),envPath,objectKey,pin.sha256,String(pin.size),Buffer.from(JSON.stringify(pin.releaseNotes)).toString('base64')], { input:check,encoding:'utf8' })
      assert.equal((await readFile(envPath,'utf8')), body)
      assert.doesNotMatch(result.stdout + result.stderr,/not-for-logs/)
      return result
    }
    const good = await execute(fixture)
    assert.equal(good.status,0,good.stderr)
    assert.match(good.stdout,/BETA50_PERSISTED_METADATA=VERIFIED/)
    for (const key of Object.keys(fixture)) {
      const bad = await execute({...fixture,[key]:'invalid'})
      assert.notEqual(bad.status,0,key)
      assert.match(bad.stderr,new RegExp('BETA50_PERSISTED_METADATA_MISMATCH:'+key))
      assert.doesNotMatch(bad.stdout,/BETA50_PERSISTED_METADATA=VERIFIED/)
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})

test('beta51 verify-only reload checks all persisted metadata before PM2 without another write', async () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  const parsed = parse(workflow) as { jobs: { configure: { steps: Array<{name: string; if?: string; run?: string}> } } }
  const steps = parsed.jobs.configure.steps
  const cas = steps.find(step => step.name === 'Update only Android version variables in production shared env')!
  assert.equal(cas.if, 'inputs.verify_only != true')
  const reload = steps.find(step => step.name === 'Reload only the web process and verify the active metadata')!
  assert.equal(reload.if, undefined)
  const run = reload.run!
  assert.match(run, /beta51\) expected_version_code=64/)
  assert.match(run, /EXPECTED_VERSION_CODE.*\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)\$/)
  assert.ok(run.indexOf('BETA51_PERSISTED_METADATA=VERIFIED') < run.indexOf('pm2 reload easonfansclub --update-env'))
  assert.match(run, /flock -n/)
  const check = [...run.matchAll(/<<'PERSISTED'\n([\s\S]*?)\nPERSISTED/g)].find(match => match[1].includes('BETA51_PERSISTED_METADATA=VERIFIED'))?.[1]
  assert.ok(check)
  const pin = { versionName:'1.0.0-beta.51', versionCode:64, mobileCommit:'1'.repeat(40), sha256:'C'.repeat(64), size:186000000, releaseNotes:['a','b','c','d','e','Beta.51 \u5185\u6d4b\u7248\u672c'] }
  const objectKey = 'android/releases/ECFC-1.0.0-beta.51-internal-code64-' + pin.mobileCommit + '-run123-attempt1.apk'
  const fixture = {ANDROID_VERSION_NAME: pin.versionName, ANDROID_VERSION_CODE: String(pin.versionCode), ANDROID_MINIMUM_VERSION_CODE: '19', ANDROID_FORCE_UPDATE: 'false', ANDROID_APK_COS_KEY: objectKey, ANDROID_APK_SHA256: pin.sha256, ANDROID_APK_SIZE: String(pin.size), ANDROID_RELEASE_NOTES: JSON.stringify(pin.releaseNotes), ANDROID_PUBLISHED_AT: '2026-12-22T23:06:00Z'}
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ecfc-beta51-resume-'))
  try {
    const envPath = path.join(temp, 'fixture.env')
    const { writeFile } = await import('node:fs/promises')
    const execute = async (values: Record<string,string>) => {
      const body = Object.entries({...values, PRIVATE_QA_VALUE: 'not-for-logs'}).map(([key,value]) => key + "='" + value + "'").join('\n')
      await writeFile(envPath, body)
      const result = spawnSync(process.execPath, ['-',process.cwd(),envPath,objectKey,pin.sha256,String(pin.size),Buffer.from(JSON.stringify(pin.releaseNotes)).toString('base64')], { input:check,encoding:'utf8' })
      assert.equal((await readFile(envPath,'utf8')), body)
      assert.doesNotMatch(result.stdout + result.stderr,/not-for-logs/)
      return result
    }
    const good = await execute(fixture)
    assert.equal(good.status,0,good.stderr)
    assert.match(good.stdout,/BETA51_PERSISTED_METADATA=VERIFIED/)
    for (const key of Object.keys(fixture)) {
      const bad = await execute({...fixture,[key]:'invalid'})
      assert.notEqual(bad.status,0,key)
      assert.match(bad.stderr,new RegExp('BETA51_PERSISTED_METADATA_MISMATCH:'+key))
      assert.doesNotMatch(bad.stdout,/BETA51_PERSISTED_METADATA=VERIFIED/)
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})

test('beta52 verify-only reload checks all persisted metadata before PM2 without another write', async () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  const parsed = parse(workflow) as { jobs: { configure: { steps: Array<{name: string; if?: string; run?: string}> } } }
  const steps = parsed.jobs.configure.steps
  const cas = steps.find(step => step.name === 'Update only Android version variables in production shared env')!
  assert.equal(cas.if, 'inputs.verify_only != true')
  const reload = steps.find(step => step.name === 'Reload only the web process and verify the active metadata')!
  assert.equal(reload.if, undefined)
  const run = reload.run!
  assert.match(run, /beta52\) expected_version_code=65/)
  assert.match(run, /EXPECTED_VERSION_CODE.*\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)\$/)
  assert.ok(run.indexOf('BETA52_PERSISTED_METADATA=VERIFIED') < run.indexOf('pm2 reload easonfansclub --update-env'))
  assert.match(run, /flock -n/)
  const check = [...run.matchAll(/<<'PERSISTED'\n([\s\S]*?)\nPERSISTED/g)].find(match => match[1].includes('BETA52_PERSISTED_METADATA=VERIFIED'))?.[1]
  assert.ok(check)
  const pin = { versionName:'1.0.0-beta.52', versionCode:65, mobileCommit:'1'.repeat(40), sha256:'C'.repeat(64), size:186000000, releaseNotes:['a','b','c','d','e','Beta.52 \u5185\u6d4b\u7248\u672c'] }
  const objectKey = 'android/releases/ECFC-1.0.0-beta.52-internal-code65-' + pin.mobileCommit + '-run123-attempt1.apk'
  const fixture = {ANDROID_VERSION_NAME: pin.versionName, ANDROID_VERSION_CODE: String(pin.versionCode), ANDROID_MINIMUM_VERSION_CODE: '19', ANDROID_FORCE_UPDATE: 'false', ANDROID_APK_COS_KEY: objectKey, ANDROID_APK_SHA256: pin.sha256, ANDROID_APK_SIZE: String(pin.size), ANDROID_RELEASE_NOTES: JSON.stringify(pin.releaseNotes), ANDROID_PUBLISHED_AT: '2026-12-22T23:06:00Z'}
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ecfc-beta52-resume-'))
  try {
    const envPath = path.join(temp, 'fixture.env')
    const { writeFile } = await import('node:fs/promises')
    const execute = async (values: Record<string,string>) => {
      const body = Object.entries({...values, PRIVATE_QA_VALUE: 'not-for-logs'}).map(([key,value]) => key + "='" + value + "'").join('\n')
      await writeFile(envPath, body)
      const result = spawnSync(process.execPath, ['-',process.cwd(),envPath,objectKey,pin.sha256,String(pin.size),Buffer.from(JSON.stringify(pin.releaseNotes)).toString('base64')], { input:check,encoding:'utf8' })
      assert.equal((await readFile(envPath,'utf8')), body)
      assert.doesNotMatch(result.stdout + result.stderr,/not-for-logs/)
      return result
    }
    const good = await execute(fixture)
    assert.equal(good.status,0,good.stderr)
    assert.match(good.stdout,/BETA52_PERSISTED_METADATA=VERIFIED/)
    for (const key of Object.keys(fixture)) {
      const bad = await execute({...fixture,[key]:'invalid'})
      assert.notEqual(bad.status,0,key)
      assert.match(bad.stderr,new RegExp('BETA52_PERSISTED_METADATA_MISMATCH:'+key))
      assert.doesNotMatch(bad.stdout,/BETA52_PERSISTED_METADATA=VERIFIED/)
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})

test('beta53 verify-only reload checks all persisted metadata before PM2 without another write', async () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  const parsed = parse(workflow) as { jobs: { configure: { steps: Array<{name: string; if?: string; run?: string}> } } }
  const steps = parsed.jobs.configure.steps
  const cas = steps.find(step => step.name === 'Update only Android version variables in production shared env')!
  assert.equal(cas.if, 'inputs.verify_only != true')
  const reload = steps.find(step => step.name === 'Reload only the web process and verify the active metadata')!
  assert.equal(reload.if, undefined)
  const run = reload.run!
  assert.match(run, /beta53\) expected_version_code=66/)
  assert.match(run, /EXPECTED_VERSION_CODE.*\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)\$/)
  assert.ok(run.indexOf('BETA53_PERSISTED_METADATA=VERIFIED') < run.indexOf('pm2 reload easonfansclub --update-env'))
  assert.match(run, /flock -n/)
  const check = [...run.matchAll(/<<'PERSISTED'\n([\s\S]*?)\nPERSISTED/g)].find(match => match[1].includes('BETA53_PERSISTED_METADATA=VERIFIED'))?.[1]
  assert.ok(check)
  const pin = { versionName:'1.0.0-beta.53', versionCode:66, mobileCommit:'1'.repeat(40), sha256:'C'.repeat(64), size:186000000, releaseNotes:['a','b','c','d','e','Beta.53 \u5185\u6d4b\u7248\u672c'] }
  const objectKey = 'android/releases/ECFC-1.0.0-beta.53-internal-code66-' + pin.mobileCommit + '-run123-attempt1.apk'
  const fixture = {ANDROID_VERSION_NAME: pin.versionName, ANDROID_VERSION_CODE: String(pin.versionCode), ANDROID_MINIMUM_VERSION_CODE: '19', ANDROID_FORCE_UPDATE: 'false', ANDROID_APK_COS_KEY: objectKey, ANDROID_APK_SHA256: pin.sha256, ANDROID_APK_SIZE: String(pin.size), ANDROID_RELEASE_NOTES: JSON.stringify(pin.releaseNotes), ANDROID_PUBLISHED_AT: '2026-12-22T23:06:00Z'}
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ecfc-beta53-resume-'))
  try {
    const envPath = path.join(temp, 'fixture.env')
    const { writeFile } = await import('node:fs/promises')
    const execute = async (values: Record<string,string>) => {
      const body = Object.entries({...values, PRIVATE_QA_VALUE: 'not-for-logs'}).map(([key,value]) => key + "='" + value + "'").join('\n')
      await writeFile(envPath, body)
      const result = spawnSync(process.execPath, ['-',process.cwd(),envPath,objectKey,pin.sha256,String(pin.size),Buffer.from(JSON.stringify(pin.releaseNotes)).toString('base64')], { input:check,encoding:'utf8' })
      assert.equal((await readFile(envPath,'utf8')), body)
      assert.doesNotMatch(result.stdout + result.stderr,/not-for-logs/)
      return result
    }
    const good = await execute(fixture)
    assert.equal(good.status,0,good.stderr)
    assert.match(good.stdout,/BETA53_PERSISTED_METADATA=VERIFIED/)
    for (const key of Object.keys(fixture)) {
      const bad = await execute({...fixture,[key]:'invalid'})
      assert.notEqual(bad.status,0,key)
      assert.match(bad.stderr,new RegExp('BETA53_PERSISTED_METADATA_MISMATCH:'+key))
      assert.doesNotMatch(bad.stdout,/BETA53_PERSISTED_METADATA=VERIFIED/)
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})

test('beta54 verify-only reload checks all persisted metadata before PM2 without another write', async () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  const parsed = parse(workflow) as { jobs: { configure: { steps: Array<{name: string; if?: string; run?: string}> } } }
  const steps = parsed.jobs.configure.steps
  const cas = steps.find(step => step.name === 'Update only Android version variables in production shared env')!
  assert.equal(cas.if, 'inputs.verify_only != true')
  const reload = steps.find(step => step.name === 'Reload only the web process and verify the active metadata')!
  assert.equal(reload.if, undefined)
  const run = reload.run!
  assert.match(run, /beta54\) expected_version_code=67/)
  assert.match(run, /EXPECTED_VERSION_CODE.*\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)\$/)
  assert.ok(run.indexOf('BETA54_PERSISTED_METADATA=VERIFIED') < run.indexOf('pm2 reload easonfansclub --update-env'))
  assert.match(run, /flock -n/)
  const check = [...run.matchAll(/<<'PERSISTED'\n([\s\S]*?)\nPERSISTED/g)].find(match => match[1].includes('BETA54_PERSISTED_METADATA=VERIFIED'))?.[1]
  assert.ok(check)
  const pin = { versionName:'1.0.0-beta.54', versionCode:67, mobileCommit:'1'.repeat(40), sha256:'C'.repeat(64), size:186000000, releaseNotes:['a','b','c','d','e','Beta.54 \u5185\u6d4b\u7248\u672c'] }
  const objectKey = 'android/releases/ECFC-1.0.0-beta.54-internal-code67-' + pin.mobileCommit + '-run123-attempt1.apk'
  const fixture = {ANDROID_VERSION_NAME: pin.versionName, ANDROID_VERSION_CODE: String(pin.versionCode), ANDROID_MINIMUM_VERSION_CODE: '19', ANDROID_FORCE_UPDATE: 'false', ANDROID_APK_COS_KEY: objectKey, ANDROID_APK_SHA256: pin.sha256, ANDROID_APK_SIZE: String(pin.size), ANDROID_RELEASE_NOTES: JSON.stringify(pin.releaseNotes), ANDROID_PUBLISHED_AT: '2026-12-22T23:06:00Z'}
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ecfc-beta54-resume-'))
  try {
    const envPath = path.join(temp, 'fixture.env')
    const { writeFile } = await import('node:fs/promises')
    const execute = async (values: Record<string,string>) => {
      const body = Object.entries({...values, PRIVATE_QA_VALUE: 'not-for-logs'}).map(([key,value]) => key + "='" + value + "'").join('\n')
      await writeFile(envPath, body)
      const result = spawnSync(process.execPath, ['-',process.cwd(),envPath,objectKey,pin.sha256,String(pin.size),Buffer.from(JSON.stringify(pin.releaseNotes)).toString('base64')], { input:check,encoding:'utf8' })
      assert.equal((await readFile(envPath,'utf8')), body)
      assert.doesNotMatch(result.stdout + result.stderr,/not-for-logs/)
      return result
    }
    const good = await execute(fixture)
    assert.equal(good.status,0,good.stderr)
    assert.match(good.stdout,/BETA54_PERSISTED_METADATA=VERIFIED/)
    for (const key of Object.keys(fixture)) {
      const bad = await execute({...fixture,[key]:'invalid'})
      assert.notEqual(bad.status,0,key)
      assert.match(bad.stderr,new RegExp('BETA54_PERSISTED_METADATA_MISMATCH:'+key))
      assert.doesNotMatch(bad.stdout,/BETA54_PERSISTED_METADATA=VERIFIED/)
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})

test('beta55 verify-only reload checks all persisted metadata before PM2 without another write', async () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  const parsed = parse(workflow) as { jobs: { configure: { steps: Array<{name: string; if?: string; run?: string}> } } }
  const steps = parsed.jobs.configure.steps
  const cas = steps.find(step => step.name === 'Update only Android version variables in production shared env')!
  assert.equal(cas.if, 'inputs.verify_only != true')
  const reload = steps.find(step => step.name === 'Reload only the web process and verify the active metadata')!
  assert.equal(reload.if, undefined)
  const run = reload.run!
  assert.match(run, /beta55\) expected_version_code=68/)
  assert.match(run, /EXPECTED_VERSION_CODE.*\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)\$/)
  assert.ok(run.indexOf('BETA55_PERSISTED_METADATA=VERIFIED') < run.indexOf('pm2 reload easonfansclub --update-env'))
  assert.match(run, /flock -n/)
  const check = [...run.matchAll(/<<'PERSISTED'\n([\s\S]*?)\nPERSISTED/g)].find(match => match[1].includes('BETA55_PERSISTED_METADATA=VERIFIED'))?.[1]
  assert.ok(check)
  const pin = { versionName:'1.0.0-beta.55', versionCode:68, mobileCommit:'1'.repeat(40), sha256:'C'.repeat(64), size:186000000, releaseNotes:['a','b','c','d','e','Beta.55 \u5185\u6d4b\u7248\u672c'] }
  const objectKey = 'android/releases/ECFC-1.0.0-beta.55-internal-code68-' + pin.mobileCommit + '-run123-attempt1.apk'
  const fixture = {ANDROID_VERSION_NAME: pin.versionName, ANDROID_VERSION_CODE: String(pin.versionCode), ANDROID_MINIMUM_VERSION_CODE: '19', ANDROID_FORCE_UPDATE: 'false', ANDROID_APK_COS_KEY: objectKey, ANDROID_APK_SHA256: pin.sha256, ANDROID_APK_SIZE: String(pin.size), ANDROID_RELEASE_NOTES: JSON.stringify(pin.releaseNotes), ANDROID_PUBLISHED_AT: '2026-12-22T23:06:00Z'}
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ecfc-beta55-resume-'))
  try {
    const envPath = path.join(temp, 'fixture.env')
    const { writeFile } = await import('node:fs/promises')
    const execute = async (values: Record<string,string>) => {
      const body = Object.entries({...values, PRIVATE_QA_VALUE: 'not-for-logs'}).map(([key,value]) => key + "='" + value + "'").join('\n')
      await writeFile(envPath, body)
      const result = spawnSync(process.execPath, ['-',process.cwd(),envPath,objectKey,pin.sha256,String(pin.size),Buffer.from(JSON.stringify(pin.releaseNotes)).toString('base64')], { input:check,encoding:'utf8' })
      assert.equal((await readFile(envPath,'utf8')), body)
      assert.doesNotMatch(result.stdout + result.stderr,/not-for-logs/)
      return result
    }
    const good = await execute(fixture)
    assert.equal(good.status,0,good.stderr)
    assert.match(good.stdout,/BETA55_PERSISTED_METADATA=VERIFIED/)
    for (const key of Object.keys(fixture)) {
      const bad = await execute({...fixture,[key]:'invalid'})
      assert.notEqual(bad.status,0,key)
      assert.match(bad.stderr,new RegExp('BETA55_PERSISTED_METADATA_MISMATCH:'+key))
      assert.doesNotMatch(bad.stdout,/BETA55_PERSISTED_METADATA=VERIFIED/)
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})

test('beta56 verify-only reload checks all persisted metadata before PM2 without another write', async () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  const parsed = parse(workflow) as { jobs: { configure: { steps: Array<{name: string; if?: string; run?: string}> } } }
  const steps = parsed.jobs.configure.steps
  const cas = steps.find(step => step.name === 'Update only Android version variables in production shared env')!
  assert.equal(cas.if, 'inputs.verify_only != true')
  const reload = steps.find(step => step.name === 'Reload only the web process and verify the active metadata')!
  assert.equal(reload.if, undefined)
  const run = reload.run!
  assert.match(run, /beta56\) expected_version_code=69/)
  assert.match(run, /EXPECTED_VERSION_CODE.*\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)\$/)
  assert.ok(run.indexOf('BETA56_PERSISTED_METADATA=VERIFIED') < run.indexOf('pm2 reload easonfansclub --update-env'))
  assert.match(run, /flock -n/)
  const check = [...run.matchAll(/<<'PERSISTED'\n([\s\S]*?)\nPERSISTED/g)].find(match => match[1].includes('BETA56_PERSISTED_METADATA=VERIFIED'))?.[1]
  assert.ok(check)
  const pin = { versionName:'1.0.0-beta.56', versionCode:69, mobileCommit:'1'.repeat(40), sha256:'C'.repeat(64), size:186000000, releaseNotes:['a','b','c','d','e','Beta.56 \u5185\u6d4b\u7248\u672c'] }
  const objectKey = 'android/releases/ECFC-1.0.0-beta.56-internal-code69-' + pin.mobileCommit + '-run123-attempt1.apk'
  const fixture = {ANDROID_VERSION_NAME: pin.versionName, ANDROID_VERSION_CODE: String(pin.versionCode), ANDROID_MINIMUM_VERSION_CODE: '19', ANDROID_FORCE_UPDATE: 'false', ANDROID_APK_COS_KEY: objectKey, ANDROID_APK_SHA256: pin.sha256, ANDROID_APK_SIZE: String(pin.size), ANDROID_RELEASE_NOTES: JSON.stringify(pin.releaseNotes), ANDROID_PUBLISHED_AT: '2026-12-22T23:06:00Z'}
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ecfc-beta56-resume-'))
  try {
    const envPath = path.join(temp, 'fixture.env')
    const { writeFile } = await import('node:fs/promises')
    const execute = async (values: Record<string,string>) => {
      const body = Object.entries({...values, PRIVATE_QA_VALUE: 'not-for-logs'}).map(([key,value]) => key + "='" + value + "'").join('\n')
      await writeFile(envPath, body)
      const result = spawnSync(process.execPath, ['-',process.cwd(),envPath,objectKey,pin.sha256,String(pin.size),Buffer.from(JSON.stringify(pin.releaseNotes)).toString('base64')], { input:check,encoding:'utf8' })
      assert.equal((await readFile(envPath,'utf8')), body)
      assert.doesNotMatch(result.stdout + result.stderr,/not-for-logs/)
      return result
    }
    const good = await execute(fixture)
    assert.equal(good.status,0,good.stderr)
    assert.match(good.stdout,/BETA56_PERSISTED_METADATA=VERIFIED/)
    for (const key of Object.keys(fixture)) {
      const bad = await execute({...fixture,[key]:'invalid'})
      assert.notEqual(bad.status,0,key)
      assert.match(bad.stderr,new RegExp('BETA56_PERSISTED_METADATA_MISMATCH:'+key))
      assert.doesNotMatch(bad.stdout,/BETA56_PERSISTED_METADATA=VERIFIED/)
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})

test('beta57 verify-only reload checks all persisted metadata before PM2 without another write', async () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  const parsed = parse(workflow) as { jobs: { configure: { steps: Array<{name: string; if?: string; run?: string}> } } }
  const steps = parsed.jobs.configure.steps
  const cas = steps.find(step => step.name === 'Update only Android version variables in production shared env')!
  assert.equal(cas.if, 'inputs.verify_only != true')
  const reload = steps.find(step => step.name === 'Reload only the web process and verify the active metadata')!
  assert.equal(reload.if, undefined)
  const run = reload.run!
  assert.match(run, /beta57\) expected_version_code=70/)
  assert.match(run, /EXPECTED_VERSION_CODE.*\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)\$/)
  assert.ok(run.indexOf('BETA57_PERSISTED_METADATA=VERIFIED') < run.indexOf('pm2 reload easonfansclub --update-env'))
  assert.match(run, /flock -n/)
  const check = [...run.matchAll(/<<'PERSISTED'\n([\s\S]*?)\nPERSISTED/g)].find(match => match[1].includes('BETA57_PERSISTED_METADATA=VERIFIED'))?.[1]
  assert.ok(check)
  const pin = { versionName:'1.0.0-beta.57', versionCode:70, mobileCommit:'1'.repeat(40), sha256:'C'.repeat(64), size:186000000, releaseNotes:['a','b','c','d','e','Beta.57 \u5185\u6d4b\u7248\u672c'] }
  const objectKey = 'android/releases/ECFC-1.0.0-beta.57-internal-code70-' + pin.mobileCommit + '-run123-attempt1.apk'
  const fixture = {ANDROID_VERSION_NAME: pin.versionName, ANDROID_VERSION_CODE: String(pin.versionCode), ANDROID_MINIMUM_VERSION_CODE: '19', ANDROID_FORCE_UPDATE: 'false', ANDROID_APK_COS_KEY: objectKey, ANDROID_APK_SHA256: pin.sha256, ANDROID_APK_SIZE: String(pin.size), ANDROID_RELEASE_NOTES: JSON.stringify(pin.releaseNotes), ANDROID_PUBLISHED_AT: '2026-12-22T23:06:00Z'}
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ecfc-beta57-resume-'))
  try {
    const envPath = path.join(temp, 'fixture.env')
    const { writeFile } = await import('node:fs/promises')
    const execute = async (values: Record<string,string>) => {
      const body = Object.entries({...values, PRIVATE_QA_VALUE: 'not-for-logs'}).map(([key,value]) => key + "='" + value + "'").join('\n')
      await writeFile(envPath, body)
      const result = spawnSync(process.execPath, ['-',process.cwd(),envPath,objectKey,pin.sha256,String(pin.size),Buffer.from(JSON.stringify(pin.releaseNotes)).toString('base64')], { input:check,encoding:'utf8' })
      assert.equal((await readFile(envPath,'utf8')), body)
      assert.doesNotMatch(result.stdout + result.stderr,/not-for-logs/)
      return result
    }
    const good = await execute(fixture)
    assert.equal(good.status,0,good.stderr)
    assert.match(good.stdout,/BETA57_PERSISTED_METADATA=VERIFIED/)
    for (const key of Object.keys(fixture)) {
      const bad = await execute({...fixture,[key]:'invalid'})
      assert.notEqual(bad.status,0,key)
      assert.match(bad.stderr,new RegExp('BETA57_PERSISTED_METADATA_MISMATCH:'+key))
      assert.doesNotMatch(bad.stdout,/BETA57_PERSISTED_METADATA=VERIFIED/)
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})

test('beta58 verify-only reload checks all persisted metadata before PM2 without another write', async () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  const parsed = parse(workflow) as { jobs: { configure: { steps: Array<{name: string; if?: string; run?: string}> } } }
  const steps = parsed.jobs.configure.steps
  const cas = steps.find(step => step.name === 'Update only Android version variables in production shared env')!
  assert.equal(cas.if, 'inputs.verify_only != true')
  const reload = steps.find(step => step.name === 'Reload only the web process and verify the active metadata')!
  assert.equal(reload.if, undefined)
  const run = reload.run!
  assert.match(run, /beta58\) expected_version_code=71/)
  assert.match(run, /EXPECTED_VERSION_CODE.*\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)\$/)
  assert.ok(run.indexOf('BETA58_PERSISTED_METADATA=VERIFIED') < run.indexOf('pm2 reload easonfansclub --update-env'))
  assert.match(run, /flock -n/)
  const check = [...run.matchAll(/<<'PERSISTED'\n([\s\S]*?)\nPERSISTED/g)].find(match => match[1].includes('BETA58_PERSISTED_METADATA=VERIFIED'))?.[1]
  assert.ok(check)
  const pin = { versionName:'1.0.0-beta.58', versionCode:71, mobileCommit:'1'.repeat(40), sha256:'C'.repeat(64), size:186000000, releaseNotes:['a','b','c','d','e','Beta.58 \u5185\u6d4b\u7248\u672c'] }
  const objectKey = 'android/releases/ECFC-1.0.0-beta.58-internal-code71-' + pin.mobileCommit + '-run123-attempt1.apk'
  const fixture = {ANDROID_VERSION_NAME: pin.versionName, ANDROID_VERSION_CODE: String(pin.versionCode), ANDROID_MINIMUM_VERSION_CODE: '19', ANDROID_FORCE_UPDATE: 'false', ANDROID_APK_COS_KEY: objectKey, ANDROID_APK_SHA256: pin.sha256, ANDROID_APK_SIZE: String(pin.size), ANDROID_RELEASE_NOTES: JSON.stringify(pin.releaseNotes), ANDROID_PUBLISHED_AT: '2026-12-22T23:06:00Z'}
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ecfc-beta58-resume-'))
  try {
    const envPath = path.join(temp, 'fixture.env')
    const { writeFile } = await import('node:fs/promises')
    const execute = async (values: Record<string,string>) => {
      const body = Object.entries({...values, PRIVATE_QA_VALUE: 'not-for-logs'}).map(([key,value]) => key + "='" + value + "'").join('\n')
      await writeFile(envPath, body)
      const result = spawnSync(process.execPath, ['-',process.cwd(),envPath,objectKey,pin.sha256,String(pin.size),Buffer.from(JSON.stringify(pin.releaseNotes)).toString('base64')], { input:check,encoding:'utf8' })
      assert.equal((await readFile(envPath,'utf8')), body)
      assert.doesNotMatch(result.stdout + result.stderr,/not-for-logs/)
      return result
    }
    const good = await execute(fixture)
    assert.equal(good.status,0,good.stderr)
    assert.match(good.stdout,/BETA58_PERSISTED_METADATA=VERIFIED/)
    for (const key of Object.keys(fixture)) {
      const bad = await execute({...fixture,[key]:'invalid'})
      assert.notEqual(bad.status,0,key)
      assert.match(bad.stderr,new RegExp('BETA58_PERSISTED_METADATA_MISMATCH:'+key))
      assert.doesNotMatch(bad.stdout,/BETA58_PERSISTED_METADATA=VERIFIED/)
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})

test('beta59 verify-only reload checks all persisted metadata before PM2 without another write', async () => {
  const workflow = read('.github/workflows/configure-android-version.yml')
  const parsed = parse(workflow) as { jobs: { configure: { steps: Array<{name: string; if?: string; run?: string}> } } }
  const steps = parsed.jobs.configure.steps
  const cas = steps.find(step => step.name === 'Update only Android version variables in production shared env')!
  assert.equal(cas.if, 'inputs.verify_only != true')
  const reload = steps.find(step => step.name === 'Reload only the web process and verify the active metadata')!
  assert.equal(reload.if, undefined)
  const run = reload.run!
  assert.match(run, /beta59\) expected_version_code=72/)
  assert.match(run, /EXPECTED_VERSION_CODE.*\|56\|57\|58\|59\|60\|61\|62\|63\|64\|65\|66\|67\|68\|69\|70\|71\|72\)\$/)
  assert.ok(run.indexOf('BETA59_PERSISTED_METADATA=VERIFIED') < run.indexOf('pm2 reload easonfansclub --update-env'))
  assert.match(run, /flock -n/)
  const check = [...run.matchAll(/<<'PERSISTED'\n([\s\S]*?)\nPERSISTED/g)].find(match => match[1].includes('BETA59_PERSISTED_METADATA=VERIFIED'))?.[1]
  assert.ok(check)
  const pin = { versionName:'1.0.0-beta.59', versionCode:72, mobileCommit:'1'.repeat(40), sha256:'C'.repeat(64), size:186000000, releaseNotes:['a','b','c','d','e','Beta.59 \u5185\u6d4b\u7248\u672c'] }
  const objectKey = 'android/releases/ECFC-1.0.0-beta.59-internal-code72-' + pin.mobileCommit + '-run123-attempt1.apk'
  const fixture = {ANDROID_VERSION_NAME: pin.versionName, ANDROID_VERSION_CODE: String(pin.versionCode), ANDROID_MINIMUM_VERSION_CODE: '19', ANDROID_FORCE_UPDATE: 'false', ANDROID_APK_COS_KEY: objectKey, ANDROID_APK_SHA256: pin.sha256, ANDROID_APK_SIZE: String(pin.size), ANDROID_RELEASE_NOTES: JSON.stringify(pin.releaseNotes), ANDROID_PUBLISHED_AT: '2026-12-22T23:06:00Z'}
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ecfc-beta59-resume-'))
  try {
    const envPath = path.join(temp, 'fixture.env')
    const { writeFile } = await import('node:fs/promises')
    const execute = async (values: Record<string,string>) => {
      const body = Object.entries({...values, PRIVATE_QA_VALUE: 'not-for-logs'}).map(([key,value]) => key + "='" + value + "'").join('\n')
      await writeFile(envPath, body)
      const result = spawnSync(process.execPath, ['-',process.cwd(),envPath,objectKey,pin.sha256,String(pin.size),Buffer.from(JSON.stringify(pin.releaseNotes)).toString('base64')], { input:check,encoding:'utf8' })
      assert.equal((await readFile(envPath,'utf8')), body)
      assert.doesNotMatch(result.stdout + result.stderr,/not-for-logs/)
      return result
    }
    const good = await execute(fixture)
    assert.equal(good.status,0,good.stderr)
    assert.match(good.stdout,/BETA59_PERSISTED_METADATA=VERIFIED/)
    for (const key of Object.keys(fixture)) {
      const bad = await execute({...fixture,[key]:'invalid'})
      assert.notEqual(bad.status,0,key)
      assert.match(bad.stderr,new RegExp('BETA59_PERSISTED_METADATA_MISMATCH:'+key))
      assert.doesNotMatch(bad.stdout,/BETA59_PERSISTED_METADATA=VERIFIED/)
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})

test('the production reload SSH heredoc is independently valid Bash syntax', () => {
  const workflow = parse(read('.github/workflows/configure-android-version.yml')) as { jobs: { configure: { steps: Array<{ name: string; run?: string }> } } }
  const run = workflow.jobs.configure.steps.find(step => step.name === 'Reload only the web process and verify the active metadata')?.run
  assert.ok(run)
  // The outer workflow parser sees the remote Bash as a literal heredoc;
  // parse that exact inner program as well, without executing it or using SSH.
  const remote = run.match(/<<'REMOTE'\n([\s\S]+?)\nREMOTE(?:\n|$)/)?.[1]
  assert.ok(remote, 'production reload heredoc must be present')
  const bash = process.platform === 'win32' ? path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe') : 'bash'
  const syntax = spawnSync(bash, ['-n'], {input: remote + '\n', encoding:'utf8'})
  assert.equal(syntax.error, undefined)
  assert.equal(syntax.status, 0, syntax.stderr)
})
