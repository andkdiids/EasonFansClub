import { randomUUID, createHash } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, closeSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync, chownSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import path from 'node:path'

const PRODUCTION_APP_DIR = '/home/apps/easonfansclub'
const moduleRequire = process.argv[1] === '-' && process.env.APP_DIR === PRODUCTION_APP_DIR
  ? createRequire(path.join(PRODUCTION_APP_DIR, 'current', 'package.json'))
  : createRequire(import.meta.url)
const dotenv = moduleRequire('dotenv')
const METADATA_KEYS = Object.freeze([
  'ANDROID_VERSION_NAME',
  'ANDROID_VERSION_CODE',
  'ANDROID_MINIMUM_VERSION_CODE',
  'ANDROID_FORCE_UPDATE',
  'ANDROID_APK_COS_KEY',
  'ANDROID_APK_SHA256',
  'ANDROID_APK_SIZE',
  'ANDROID_RELEASE_NOTES',
  'ANDROID_PUBLISHED_AT',
])
const RC11_APK_SHA256 = '9E620936CCBA72ACF81D811AA907800AD142873885D9E63C335E3465D39ADD6C'
const RC11_APK_SIZE = 183802143
const CODE30_APK_SHA256 = 'D2CA0817E23431EFAB87E992BA544C4B213981E3E8651D67AF49324B440FC967'
const CODE30_APK_SIZE = 184246197
const RC12_APK_SHA256 = '50726672C4137610122DDFFC8650D3073D72B0F9E89CD0738B7CFDF85CA13271'
const RC12_APK_SIZE = 180263015
const RC13_APK_SHA256 = '5D39F4CD071D2D4B78EA82DFEFEE7D2069A8E9D6425D223D0D3F11A1F50F7BF7'
const RC13_APK_SIZE = 183811739
const RC14_APK_SHA256 = '450AA28BD98D614C61B18A3BF981F36EEE4C168459EAEF74D1665A54221692AB'
const RC14_APK_SIZE = 183849255
const CODE34_ROLLBACK_OBJECT_KEY = 'android/releases/ECFC-1.0.0-beta.21-release-beta21-rc14-20261111-024245-run42947606564-attempt1.apk'
const BETA22_APK_SHA256 = '86028B1E16F21C0B94F44B2AC20A9D8FBAD428B905113A3CBC3EB81971625133'
const BETA22_APK_SIZE = 183859547
const CODE35_ROLLBACK_OBJECT_KEY = 'android/releases/ECFC-1.0.0-beta.22-release-beta22-20261113-231557-run43525510050-attempt1.apk'
const BETA23_APK_SHA256 = '5FDFF851DD3A0A5C79E70EF02BF18928F59E486765175C5C7039995216260900'
const BETA23_APK_SIZE = 183952296
const CODE36_ROLLBACK_OBJECT_KEY = 'android/releases/ECFC-1.0.0-beta.23-release-beta23-20261117-165256-run44129016214-attempt1.apk'
const CODE33_ROLLBACK_OBJECT_KEY = 'android/releases/ECFC-1.0.0-beta.21-release-beta21-rc13-20261104-203019-run41906858324-attempt1.apk'
const CODE31_ROLLBACK_OBJECT_KEY = 'android/releases/ECFC-1.0.0-beta.21-release-beta21-rc11-20261102-205722-run41523510243-attempt1.apk'
const CODE32_ROLLBACK_OBJECT_KEY = 'android/releases/ECFC-1.0.0-beta.21-release-beta21-rc12-20261103-185753-run41698377689-attempt1.apk'

function requireThat(condition, code) {
  if (!condition) throw new Error(code)
}

function validateMetadata(metadata, rc13Pin, rc14Pin, beta22Pin, beta23Pin, beta24Pin, beta26Pin, beta27Pin, beta28Pin, beta29Pin, beta30Pin, beta31Pin, beta32Pin, beta33Pin, beta34Pin, beta35Pin, beta36Pin, beta37Pin, beta38Pin, beta39Pin, beta40Pin, beta41Pin, beta43Pin, beta44Pin, beta45Pin, beta46Pin, beta47Pin, beta48Pin, beta49Pin, beta50Pin, beta51Pin, beta52Pin, beta53Pin, beta54Pin, beta55Pin, beta56Pin, beta57Pin, beta58Pin, beta59Pin) {
  requireThat(metadata && typeof metadata === 'object' && !Array.isArray(metadata), 'INVALID_METADATA')
  const actualKeys = Object.keys(metadata).sort()
  requireThat(JSON.stringify(actualKeys) === JSON.stringify([...METADATA_KEYS].sort()), 'INVALID_METADATA_KEYS')
  requireThat(metadata.ANDROID_VERSION_NAME === (metadata.ANDROID_VERSION_CODE === 59 ? '1.0.0-beta.46' : metadata.ANDROID_VERSION_CODE === 60 ? '1.0.0-beta.47' : metadata.ANDROID_VERSION_CODE === 61 ? '1.0.0-beta.48' : metadata.ANDROID_VERSION_CODE === 62 ? '1.0.0-beta.49' : metadata.ANDROID_VERSION_CODE === 63 ? '1.0.0-beta.50' : metadata.ANDROID_VERSION_CODE === 64 ? '1.0.0-beta.51' : metadata.ANDROID_VERSION_CODE === 65 ? '1.0.0-beta.52' : metadata.ANDROID_VERSION_CODE === 66 ? '1.0.0-beta.53' : metadata.ANDROID_VERSION_CODE === 67 ? '1.0.0-beta.54' : metadata.ANDROID_VERSION_CODE === 68 ? '1.0.0-beta.55' : metadata.ANDROID_VERSION_CODE === 69 ? '1.0.0-beta.56' : metadata.ANDROID_VERSION_CODE === 70 ? '1.0.0-beta.57' : metadata.ANDROID_VERSION_CODE === 71 ? '1.0.0-beta.58' : metadata.ANDROID_VERSION_CODE === 72 ? '1.0.0-beta.59' : metadata.ANDROID_VERSION_CODE === 58 ? '1.0.0-beta.45' : metadata.ANDROID_VERSION_CODE === 57 ? '1.0.0-beta.44' : metadata.ANDROID_VERSION_CODE === 56 ? '1.0.0-beta.43' : metadata.ANDROID_VERSION_CODE === 54 ? '1.0.0-beta.41' : metadata.ANDROID_VERSION_CODE === 53 ? '1.0.0-beta.40' : metadata.ANDROID_VERSION_CODE === 52 ? '1.0.0-beta.39' : metadata.ANDROID_VERSION_CODE === 51 ? '1.0.0-beta.38' : metadata.ANDROID_VERSION_CODE === 50 ? '1.0.0-beta.37' : metadata.ANDROID_VERSION_CODE === 49 ? '1.0.0-beta.36' : metadata.ANDROID_VERSION_CODE === 48 ? '1.0.0-beta.35' : metadata.ANDROID_VERSION_CODE === 47 ? '1.0.0-beta.34' : metadata.ANDROID_VERSION_CODE === 46 ? '1.0.0-beta.33' : metadata.ANDROID_VERSION_CODE === 45 ? '1.0.0-beta.32' : metadata.ANDROID_VERSION_CODE === 44 ? '1.0.0-beta.31' : metadata.ANDROID_VERSION_CODE === 43 ? '1.0.0-beta.30' : metadata.ANDROID_VERSION_CODE === 42 ? '1.0.0-beta.29' : metadata.ANDROID_VERSION_CODE === 41 ? '1.0.0-beta.28' : metadata.ANDROID_VERSION_CODE === 40 ? '1.0.0-beta.27' : metadata.ANDROID_VERSION_CODE === 39 ? '1.0.0-beta.26' : metadata.ANDROID_VERSION_CODE === 37 ? '1.0.0-beta.24' : metadata.ANDROID_VERSION_CODE === 36 ? '1.0.0-beta.23' : metadata.ANDROID_VERSION_CODE === 35 ? '1.0.0-beta.22' : '1.0.0-beta.21'), 'INVALID_VERSION_NAME')
  const releaseCandidate = metadata.ANDROID_VERSION_CODE === 23 ? 'rc3'
    : metadata.ANDROID_VERSION_CODE === 24 ? 'rc4'
      : metadata.ANDROID_VERSION_CODE === 25 ? 'rc5'
      : metadata.ANDROID_VERSION_CODE === 26 ? 'rc6'
        : metadata.ANDROID_VERSION_CODE === 27 ? 'rc7'
          : metadata.ANDROID_VERSION_CODE === 28 ? 'rc8'
            : metadata.ANDROID_VERSION_CODE === 29 ? 'rc9'
              : metadata.ANDROID_VERSION_CODE === 30 ? 'rc10'
                : metadata.ANDROID_VERSION_CODE === 31 ? 'rc11'
                  : metadata.ANDROID_VERSION_CODE === 32 ? 'rc12'
                    : metadata.ANDROID_VERSION_CODE === 33 ? 'rc13'
                    : metadata.ANDROID_VERSION_CODE === 34 ? 'rc14' : metadata.ANDROID_VERSION_CODE === 35 ? 'beta22' : metadata.ANDROID_VERSION_CODE === 36 ? 'beta23' : metadata.ANDROID_VERSION_CODE === 37 ? 'beta24' : metadata.ANDROID_VERSION_CODE === 39 ? 'beta26' : metadata.ANDROID_VERSION_CODE === 40 ? 'beta27' : metadata.ANDROID_VERSION_CODE === 41 ? 'beta28' : metadata.ANDROID_VERSION_CODE === 42 ? 'beta29' : metadata.ANDROID_VERSION_CODE === 43 ? 'beta30' : metadata.ANDROID_VERSION_CODE === 44 ? 'beta31' : metadata.ANDROID_VERSION_CODE === 45 ? 'beta32' : metadata.ANDROID_VERSION_CODE === 46 ? 'beta33' : metadata.ANDROID_VERSION_CODE === 47 ? 'beta34' : metadata.ANDROID_VERSION_CODE === 48 ? 'beta35' : metadata.ANDROID_VERSION_CODE === 49 ? 'beta36' : metadata.ANDROID_VERSION_CODE === 50 ? 'beta37' : metadata.ANDROID_VERSION_CODE === 51 ? 'beta38' : metadata.ANDROID_VERSION_CODE === 52 ? 'beta39' : metadata.ANDROID_VERSION_CODE === 53 ? 'beta40' : metadata.ANDROID_VERSION_CODE === 54 ? 'beta41' : metadata.ANDROID_VERSION_CODE === 56 ? 'beta43' : metadata.ANDROID_VERSION_CODE === 57 ? 'beta44' : metadata.ANDROID_VERSION_CODE === 58 ? 'beta45' : metadata.ANDROID_VERSION_CODE === 59 ? 'beta46' : metadata.ANDROID_VERSION_CODE === 60 ? 'beta47' : metadata.ANDROID_VERSION_CODE === 61 ? 'beta48' : metadata.ANDROID_VERSION_CODE === 62 ? 'beta49' : metadata.ANDROID_VERSION_CODE === 63 ? 'beta50' : metadata.ANDROID_VERSION_CODE === 64 ? 'beta51' : metadata.ANDROID_VERSION_CODE === 65 ? 'beta52' : metadata.ANDROID_VERSION_CODE === 66 ? 'beta53' : metadata.ANDROID_VERSION_CODE === 67 ? 'beta54' : metadata.ANDROID_VERSION_CODE === 68 ? 'beta55' : metadata.ANDROID_VERSION_CODE === 69 ? 'beta56' : metadata.ANDROID_VERSION_CODE === 70 ? 'beta57' : metadata.ANDROID_VERSION_CODE === 71 ? 'beta58' : metadata.ANDROID_VERSION_CODE === 72 ? 'beta59' : null
  requireThat(releaseCandidate !== null, 'INVALID_VERSION_CODE')
  if (releaseCandidate === 'beta24') requireThat(beta24Pin && typeof beta24Pin === 'object' && !Array.isArray(beta24Pin), 'BETA24_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta26') requireThat(beta26Pin && typeof beta26Pin === 'object' && !Array.isArray(beta26Pin), 'BETA26_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta27') requireThat(beta27Pin && typeof beta27Pin === 'object' && !Array.isArray(beta27Pin), 'BETA27_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta28') requireThat(beta28Pin && typeof beta28Pin === 'object' && !Array.isArray(beta28Pin), 'BETA28_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta29') requireThat(beta29Pin && typeof beta29Pin === 'object' && !Array.isArray(beta29Pin), 'BETA29_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta30') requireThat(beta30Pin && typeof beta30Pin === 'object' && !Array.isArray(beta30Pin), 'BETA30_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta31') requireThat(beta31Pin && typeof beta31Pin === 'object' && !Array.isArray(beta31Pin), 'BETA31_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta32') requireThat(beta32Pin && typeof beta32Pin === 'object' && !Array.isArray(beta32Pin), 'BETA32_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta33') requireThat(beta33Pin && typeof beta33Pin === 'object' && !Array.isArray(beta33Pin), 'BETA33_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta34') requireThat(beta34Pin && typeof beta34Pin === 'object' && !Array.isArray(beta34Pin), 'BETA34_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta35') requireThat(beta35Pin && typeof beta35Pin === 'object' && !Array.isArray(beta35Pin), 'BETA35_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta36') requireThat(beta36Pin && typeof beta36Pin === 'object' && !Array.isArray(beta36Pin), 'BETA36_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta37') requireThat(beta37Pin && typeof beta37Pin === 'object' && !Array.isArray(beta37Pin), 'BETA37_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta38') requireThat(beta38Pin && typeof beta38Pin === 'object' && !Array.isArray(beta38Pin), 'BETA38_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta39') requireThat(beta39Pin && typeof beta39Pin === 'object' && !Array.isArray(beta39Pin), 'BETA39_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta40') requireThat(beta40Pin && typeof beta40Pin === 'object' && !Array.isArray(beta40Pin), 'BETA40_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta41') requireThat(beta41Pin && typeof beta41Pin === 'object' && !Array.isArray(beta41Pin), 'BETA41_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta43') requireThat(beta43Pin && typeof beta43Pin === 'object' && !Array.isArray(beta43Pin), 'BETA43_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta44') requireThat(beta44Pin && typeof beta44Pin === 'object' && !Array.isArray(beta44Pin), 'BETA44_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta45') requireThat(beta45Pin && typeof beta45Pin === 'object' && !Array.isArray(beta45Pin), 'BETA45_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta46') requireThat(beta46Pin && typeof beta46Pin === 'object' && !Array.isArray(beta46Pin), 'BETA46_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta47') requireThat(beta47Pin && typeof beta47Pin === 'object' && !Array.isArray(beta47Pin), 'BETA47_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta48') requireThat(beta48Pin && typeof beta48Pin === 'object' && !Array.isArray(beta48Pin), 'BETA48_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta49') requireThat(beta49Pin && typeof beta49Pin === 'object' && !Array.isArray(beta49Pin), 'BETA49_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta50') requireThat(beta50Pin && typeof beta50Pin === 'object' && !Array.isArray(beta50Pin), 'BETA50_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta51') requireThat(beta51Pin && typeof beta51Pin === 'object' && !Array.isArray(beta51Pin), 'BETA51_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta52') requireThat(beta52Pin && typeof beta52Pin === 'object' && !Array.isArray(beta52Pin), 'BETA52_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta53') requireThat(beta53Pin && typeof beta53Pin === 'object' && !Array.isArray(beta53Pin), 'BETA53_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta54') requireThat(beta54Pin && typeof beta54Pin === 'object' && !Array.isArray(beta54Pin), 'BETA54_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta55') requireThat(beta55Pin && typeof beta55Pin === 'object' && !Array.isArray(beta55Pin), 'BETA55_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta56') requireThat(beta56Pin && typeof beta56Pin === 'object' && !Array.isArray(beta56Pin), 'BETA56_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta57') requireThat(beta57Pin && typeof beta57Pin === 'object' && !Array.isArray(beta57Pin), 'BETA57_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta58') requireThat(beta58Pin && typeof beta58Pin === 'object' && !Array.isArray(beta58Pin), 'BETA58_ARTIFACT_PIN_NOT_READY')
  if (releaseCandidate === 'beta59') requireThat(beta59Pin && typeof beta59Pin === 'object' && !Array.isArray(beta59Pin), 'BETA59_ARTIFACT_PIN_NOT_READY')
  requireThat(metadata.ANDROID_MINIMUM_VERSION_CODE === 19, 'INVALID_MINIMUM_VERSION_CODE')
  requireThat(metadata.ANDROID_FORCE_UPDATE === false, 'INVALID_FORCE_UPDATE')
  const objectKeyPattern = releaseCandidate === 'beta41'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.41-internal-code54-${beta41Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta43'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.43-internal-code56-${beta43Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta44'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.44-internal-code57-${beta44Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta45'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.45-internal-code58-${beta45Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta46'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.46-internal-code59-${beta46Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta47'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.47-internal-code60-${beta47Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta48'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.48-internal-code61-${beta48Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta49'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.49-internal-code62-${beta49Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta50'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.50-internal-code63-${beta50Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta51'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.51-internal-code64-${beta51Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta52'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.52-internal-code65-${beta52Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta53'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.53-internal-code66-${beta53Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta54'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.54-internal-code67-${beta54Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta55'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.55-internal-code68-${beta55Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta56'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.56-internal-code69-${beta56Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta57'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.57-internal-code70-${beta57Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta58'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.58-internal-code71-${beta58Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta59'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.59-internal-code72-${beta59Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta40'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.40-internal-code53-${beta40Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta39'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.39-internal-code52-${beta39Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta38'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.38-internal-code51-${beta38Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta37'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.37-internal-code50-${beta37Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta36'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.36-internal-code49-${beta36Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta35'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.35-internal-code48-${beta35Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta34'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.34-internal-code47-${beta34Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta33'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.33-internal-code46-${beta33Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta32'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.32-internal-code45-${beta32Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta31'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.31-internal-code44-${beta31Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta30'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.30-internal-code43-${beta30Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta29'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.29-internal-code42-${beta29Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta28'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.28-internal-code41-${beta28Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta27'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.27-internal-code40-${beta27Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta26'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.26-internal-code39-${beta26Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta24'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.24-internal-code37-${beta24Pin.mobileCommit}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : releaseCandidate === 'beta23'
    ? /^android\/releases\/ECFC-1\.0\.0-beta\.23-release-beta23-\d{8}-\d{6}-run\d+-attempt[1-9]\d*\.apk$/
    : releaseCandidate === 'beta22'
    ? /^android\/releases\/ECFC-1\.0\.0-beta\.22-release-beta22-\d{8}-\d{6}-run\d+-attempt[1-9]\d*\.apk$/
    : releaseCandidate === 'rc14'
    ? /^android\/releases\/ECFC-1\.0\.0-beta\.21-release-beta21-rc14-\d{8}-\d{6}-run\d+-attempt[1-9]\d*\.apk$/
    : releaseCandidate === 'rc11' || releaseCandidate === 'rc12' || releaseCandidate === 'rc13'
    ? new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.21-release-beta21-${releaseCandidate}-\\d{8}-\\d{6}-run\\d+-attempt[1-9]\\d*\\.apk$`)
    : new RegExp(`^android/releases/ECFC-1\\.0\\.0-beta\\.21-release-beta21-${releaseCandidate}-\\d{8}-\\d{6}\\.apk$`)

  requireThat(typeof metadata.ANDROID_APK_COS_KEY === 'string'
    && objectKeyPattern.test(metadata.ANDROID_APK_COS_KEY), 'INVALID_APK_OBJECT_KEY')
  requireThat(typeof metadata.ANDROID_APK_SHA256 === 'string'
    && /^[A-F0-9]{64}$/.test(metadata.ANDROID_APK_SHA256), 'INVALID_APK_SHA256')
  requireThat(Number.isSafeInteger(metadata.ANDROID_APK_SIZE)
    && metadata.ANDROID_APK_SIZE >= 10_000_000
    && metadata.ANDROID_APK_SIZE <= 500_000_000, 'INVALID_APK_SIZE')
  requireThat(typeof metadata.ANDROID_RELEASE_NOTES === 'string', 'INVALID_RELEASE_NOTES')
  let notes
  try { notes = JSON.parse(metadata.ANDROID_RELEASE_NOTES) } catch { throw new Error('INVALID_RELEASE_NOTES') }
  requireThat(Array.isArray(notes) && notes.length === 6
    && notes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500), 'INVALID_RELEASE_NOTES')
  requireThat(notes[5] === (releaseCandidate === 'beta46' ? 'Beta.46 \u5185\u6d4b\u7248\u672c' : releaseCandidate === 'beta48' ? 'Beta.48 \u5185\u6d4b\u7248\u672c' : releaseCandidate === 'beta49' ? 'Beta.49 \u5185\u6d4b\u7248\u672c' : releaseCandidate === 'beta50' ? 'Beta.50 \u5185\u6d4b\u7248\u672c' : releaseCandidate === 'beta51' ? 'Beta.51 \u5185\u6d4b\u7248\u672c' : releaseCandidate === 'beta52' ? 'Beta.52 \u5185\u6d4b\u7248\u672c' : releaseCandidate === 'beta53' ? 'Beta.53 \u5185\u6d4b\u7248\u672c' : releaseCandidate === 'beta54' ? 'Beta.54 \u5185\u6d4b\u7248\u672c' : releaseCandidate === 'beta55' ? 'Beta.55 \u5185\u6d4b\u7248\u672c' : releaseCandidate === 'beta56' ? 'Beta.56 \u5185\u6d4b\u7248\u672c' : releaseCandidate === 'beta57' ? 'Beta.57 \u5185\u6d4b\u7248\u672c' : releaseCandidate === 'beta58' ? 'Beta.58 \u5185\u6d4b\u7248\u672c' : releaseCandidate === 'beta59' ? 'Beta.59 \u5185\u6d4b\u7248\u672c' : releaseCandidate === 'beta47' ? 'Beta.47 \u5185\u6d4b\u7248\u672c' : releaseCandidate === 'beta45' ? 'Beta.45 \u5185\u6d4b\u7248\u672c' : releaseCandidate === 'beta44' ? 'Beta.44 \u5185\u6d4b\u7248\u672c' : releaseCandidate === 'beta43' ? 'Beta.43 内测版本' : releaseCandidate === 'beta41' ? 'Beta.41 内测版本' : releaseCandidate === 'beta40' ? 'Beta.40 内测版本' : releaseCandidate === 'beta39' ? 'Beta.39 内测版本' : releaseCandidate === 'beta38' ? 'Beta.38 内测版本' : releaseCandidate === 'beta37' ? 'Beta.37 内测版本' : releaseCandidate === 'beta36' ? 'Beta.36 内测版本' : releaseCandidate === 'beta35' ? 'Beta.35 内测版本' : releaseCandidate === 'beta34' ? 'Beta.34 内测版本' : releaseCandidate === 'beta33' ? 'Beta.33 内测版本' : releaseCandidate === 'beta32' ? 'Beta.32 内测版本' : releaseCandidate === 'beta31' ? 'Beta.31 内测版本' : releaseCandidate === 'beta30' ? 'Beta.30 内测版本' : releaseCandidate === 'beta29' ? 'Beta.29 内测版本' : releaseCandidate === 'beta28' ? 'Beta.28 内测版本' : releaseCandidate === 'beta27' ? 'Beta.27 内测版本' : releaseCandidate === 'beta26' ? 'Beta.26 内测版本' : releaseCandidate === 'beta24' ? 'Beta.24 内测版本' : releaseCandidate === 'beta23' ? 'Beta.23 正式版本' : releaseCandidate === 'beta22' ? 'Beta.22 正式版本' : `Beta.21 ${releaseCandidate.toUpperCase()} 内测版本`), 'INVALID_RELEASE_NOTES')
  requireThat(typeof metadata.ANDROID_PUBLISHED_AT === 'string'
    && Number.isFinite(Date.parse(metadata.ANDROID_PUBLISHED_AT)), 'INVALID_PUBLISHED_AT')
  if (releaseCandidate === 'rc11') {
    requireThat(metadata.ANDROID_APK_SHA256 === RC11_APK_SHA256, 'INVALID_RC11_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === RC11_APK_SIZE, 'INVALID_RC11_APK_SIZE')
  }
  if (releaseCandidate === 'rc12') {
    requireThat(metadata.ANDROID_APK_SHA256 === RC12_APK_SHA256, 'INVALID_RC12_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === RC12_APK_SIZE, 'INVALID_RC12_APK_SIZE')
  }
  if (releaseCandidate === 'rc13') {
    requireThat(rc13Pin && typeof rc13Pin === 'object' && !Array.isArray(rc13Pin)
      && JSON.stringify(Object.keys(rc13Pin).sort()) === JSON.stringify(['sha256', 'size']), 'RC13_ARTIFACT_PIN_NOT_READY')
    requireThat(typeof rc13Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rc13Pin.sha256)
      && Number.isSafeInteger(rc13Pin.size) && rc13Pin.size >= 10000000 && rc13Pin.size <= 500000000,
    'RC13_ARTIFACT_PIN_NOT_READY')
    requireThat(metadata.ANDROID_APK_SHA256 === rc13Pin.sha256, 'INVALID_RC13_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === rc13Pin.size, 'INVALID_RC13_APK_SIZE')
  }
  if (releaseCandidate === 'rc14') {
    requireThat(rc14Pin && typeof rc14Pin === 'object' && !Array.isArray(rc14Pin)
      && JSON.stringify(Object.keys(rc14Pin).sort()) === JSON.stringify(['sha256', 'size']), 'RC14_ARTIFACT_PIN_NOT_READY')
    requireThat(typeof rc14Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rc14Pin.sha256)
      && Number.isSafeInteger(rc14Pin.size) && rc14Pin.size >= 10000000 && rc14Pin.size <= 500000000,
    'RC14_ARTIFACT_PIN_NOT_READY')
    requireThat(metadata.ANDROID_APK_SHA256 === rc14Pin.sha256, 'INVALID_RC14_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === rc14Pin.size, 'INVALID_RC14_APK_SIZE')
  }
  if (releaseCandidate === 'beta22') {
    requireThat(beta22Pin && typeof beta22Pin === 'object' && !Array.isArray(beta22Pin)
      && JSON.stringify(Object.keys(beta22Pin).sort()) === JSON.stringify(['sha256', 'size']), 'BETA22_ARTIFACT_PIN_NOT_READY')
    requireThat(typeof beta22Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta22Pin.sha256)
      && Number.isSafeInteger(beta22Pin.size) && beta22Pin.size >= 10000000 && beta22Pin.size <= 500000000,
    'BETA22_ARTIFACT_PIN_NOT_READY')
    requireThat(metadata.ANDROID_APK_SHA256 === beta22Pin.sha256, 'INVALID_BETA22_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta22Pin.size, 'INVALID_BETA22_APK_SIZE')
  }
  if (releaseCandidate === 'beta23') {
    requireThat(beta23Pin && typeof beta23Pin === 'object' && !Array.isArray(beta23Pin)
      && JSON.stringify(Object.keys(beta23Pin).sort()) === JSON.stringify(['sha256', 'size']), 'BETA23_ARTIFACT_PIN_NOT_READY')
    requireThat(typeof beta23Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta23Pin.sha256)
      && Number.isSafeInteger(beta23Pin.size) && beta23Pin.size >= 10000000 && beta23Pin.size <= 500000000,
    'BETA23_ARTIFACT_PIN_NOT_READY')
    requireThat(metadata.ANDROID_APK_SHA256 === beta23Pin.sha256, 'INVALID_BETA23_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta23Pin.size, 'INVALID_BETA23_APK_SIZE')
  }
  if (releaseCandidate === 'beta24') {
    requireThat(JSON.stringify(Object.keys(beta24Pin).sort()) === JSON.stringify([
      'mobileCommit', 'releaseNotes', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA24_ARTIFACT_PIN_NOT_READY')
    requireThat(beta24Pin.versionName === '1.0.0-beta.24' && beta24Pin.versionCode === 37
      && typeof beta24Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta24Pin.mobileCommit)
      && typeof beta24Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta24Pin.sourceFile)
      && typeof beta24Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta24Pin.sha256)
      && Number.isSafeInteger(beta24Pin.size) && beta24Pin.size >= 10000000 && beta24Pin.size <= 500000000
      && Array.isArray(beta24Pin.releaseNotes) && beta24Pin.releaseNotes.length === 6
      && beta24Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA24_ARTIFACT_PIN_NOT_READY')
    requireThat(metadata.ANDROID_APK_SHA256 === beta24Pin.sha256, 'INVALID_BETA24_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta24Pin.size, 'INVALID_BETA24_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta24Pin.releaseNotes), 'INVALID_BETA24_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta26') {
    requireThat(JSON.stringify(Object.keys(beta26Pin).sort()) === JSON.stringify([
      'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA26_ARTIFACT_PIN_NOT_READY')
    requireThat(beta26Pin.versionName === '1.0.0-beta.26' && beta26Pin.versionCode === 39
      && typeof beta26Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta26Pin.mobileCommit)
      && typeof beta26Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta26Pin.sourceFile)
      && typeof beta26Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta26Pin.sha256)
      && Number.isSafeInteger(beta26Pin.size) && beta26Pin.size >= 10000000 && beta26Pin.size <= 500000000
      && Array.isArray(beta26Pin.releaseNotes) && beta26Pin.releaseNotes.length === 6
      && beta26Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA26_ARTIFACT_PIN_NOT_READY')
    // The rollback target is the release that is live right now (code 37),
    // recorded immutably so a later rollback never has to guess the object key.
    const rollback = beta26Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 37
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.24-internal-code37-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA26_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta26Pin.sha256, 'INVALID_BETA26_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta26Pin.size, 'INVALID_BETA26_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta26Pin.releaseNotes), 'INVALID_BETA26_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta27') {
    requireThat(JSON.stringify(Object.keys(beta27Pin).sort()) === JSON.stringify([
      'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA27_ARTIFACT_PIN_NOT_READY')
    requireThat(beta27Pin.versionName === '1.0.0-beta.27' && beta27Pin.versionCode === 40
      && typeof beta27Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta27Pin.mobileCommit)
      && typeof beta27Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta27Pin.sourceFile)
      && typeof beta27Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta27Pin.sha256)
      && Number.isSafeInteger(beta27Pin.size) && beta27Pin.size >= 10000000 && beta27Pin.size <= 500000000
      && Array.isArray(beta27Pin.releaseNotes) && beta27Pin.releaseNotes.length === 6
      && beta27Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA27_ARTIFACT_PIN_NOT_READY')
    const rollback = beta27Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 39
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.26-internal-code39-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA27_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta27Pin.sha256, 'INVALID_BETA27_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta27Pin.size, 'INVALID_BETA27_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta27Pin.releaseNotes), 'INVALID_BETA27_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta28') {
    requireThat(JSON.stringify(Object.keys(beta28Pin).sort()) === JSON.stringify([
      'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA28_ARTIFACT_PIN_NOT_READY')
    requireThat(beta28Pin.versionName === '1.0.0-beta.28' && beta28Pin.versionCode === 41
      && typeof beta28Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta28Pin.mobileCommit)
      && typeof beta28Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta28Pin.sourceFile)
      && typeof beta28Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta28Pin.sha256)
      && Number.isSafeInteger(beta28Pin.size) && beta28Pin.size >= 10000000 && beta28Pin.size <= 500000000
      && Array.isArray(beta28Pin.releaseNotes) && beta28Pin.releaseNotes.length === 6
      && beta28Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA28_ARTIFACT_PIN_NOT_READY')
    const rollback = beta28Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 40
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.27-internal-code40-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA28_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta28Pin.sha256, 'INVALID_BETA28_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta28Pin.size, 'INVALID_BETA28_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta28Pin.releaseNotes), 'INVALID_BETA28_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta29') {
    requireThat(JSON.stringify(Object.keys(beta29Pin).sort()) === JSON.stringify([
      'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA29_ARTIFACT_PIN_NOT_READY')
    requireThat(beta29Pin.versionName === '1.0.0-beta.29' && beta29Pin.versionCode === 42
      && typeof beta29Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta29Pin.mobileCommit)
      && typeof beta29Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta29Pin.sourceFile)
      && typeof beta29Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta29Pin.sha256)
      && Number.isSafeInteger(beta29Pin.size) && beta29Pin.size >= 10000000 && beta29Pin.size <= 500000000
      && Array.isArray(beta29Pin.releaseNotes) && beta29Pin.releaseNotes.length === 6
      && beta29Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA29_ARTIFACT_PIN_NOT_READY')
    const rollback = beta29Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 41
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.28-internal-code41-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA29_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta29Pin.sha256, 'INVALID_BETA29_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta29Pin.size, 'INVALID_BETA29_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta29Pin.releaseNotes), 'INVALID_BETA29_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta30') {
    requireThat(JSON.stringify(Object.keys(beta30Pin).sort()) === JSON.stringify([
      'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA30_ARTIFACT_PIN_NOT_READY')
    requireThat(beta30Pin.versionName === '1.0.0-beta.30' && beta30Pin.versionCode === 43
      && typeof beta30Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta30Pin.mobileCommit)
      && typeof beta30Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta30Pin.sourceFile)
      && typeof beta30Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta30Pin.sha256)
      && Number.isSafeInteger(beta30Pin.size) && beta30Pin.size >= 10000000 && beta30Pin.size <= 500000000
      && Array.isArray(beta30Pin.releaseNotes) && beta30Pin.releaseNotes.length === 6
      && beta30Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA30_ARTIFACT_PIN_NOT_READY')
    const rollback = beta30Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 42
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.29-internal-code42-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA30_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta30Pin.sha256, 'INVALID_BETA30_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta30Pin.size, 'INVALID_BETA30_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta30Pin.releaseNotes), 'INVALID_BETA30_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta31') {
    requireThat(JSON.stringify(Object.keys(beta31Pin).sort()) === JSON.stringify([
      'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA31_ARTIFACT_PIN_NOT_READY')
    requireThat(beta31Pin.versionName === '1.0.0-beta.31' && beta31Pin.versionCode === 44
      && typeof beta31Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta31Pin.mobileCommit)
      && typeof beta31Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta31Pin.sourceFile)
      && typeof beta31Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta31Pin.sha256)
      && Number.isSafeInteger(beta31Pin.size) && beta31Pin.size >= 10000000 && beta31Pin.size <= 500000000
      && Array.isArray(beta31Pin.releaseNotes) && beta31Pin.releaseNotes.length === 6
      && beta31Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA31_ARTIFACT_PIN_NOT_READY')
    const rollback = beta31Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 43
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.30-internal-code43-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA31_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta31Pin.sha256, 'INVALID_BETA31_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta31Pin.size, 'INVALID_BETA31_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta31Pin.releaseNotes), 'INVALID_BETA31_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta32') {
    requireThat(JSON.stringify(Object.keys(beta32Pin).sort()) === JSON.stringify([
      'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA32_ARTIFACT_PIN_NOT_READY')
    requireThat(beta32Pin.versionName === '1.0.0-beta.32' && beta32Pin.versionCode === 45
      && typeof beta32Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta32Pin.mobileCommit)
      && typeof beta32Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta32Pin.sourceFile)
      && typeof beta32Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta32Pin.sha256)
      && Number.isSafeInteger(beta32Pin.size) && beta32Pin.size >= 10000000 && beta32Pin.size <= 500000000
      && Array.isArray(beta32Pin.releaseNotes) && beta32Pin.releaseNotes.length === 6
      && beta32Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA32_ARTIFACT_PIN_NOT_READY')
    const rollback = beta32Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 44
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.31-internal-code44-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA32_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta32Pin.sha256, 'INVALID_BETA32_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta32Pin.size, 'INVALID_BETA32_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta32Pin.releaseNotes), 'INVALID_BETA32_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta33') {
    requireThat(JSON.stringify(Object.keys(beta33Pin).sort()) === JSON.stringify([
      'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA33_ARTIFACT_PIN_NOT_READY')
    requireThat(beta33Pin.versionName === '1.0.0-beta.33' && beta33Pin.versionCode === 46
      && typeof beta33Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta33Pin.mobileCommit)
      && typeof beta33Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta33Pin.sourceFile)
      && typeof beta33Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta33Pin.sha256)
      && Number.isSafeInteger(beta33Pin.size) && beta33Pin.size >= 10000000 && beta33Pin.size <= 500000000
      && Array.isArray(beta33Pin.releaseNotes) && beta33Pin.releaseNotes.length === 6
      && beta33Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA33_ARTIFACT_PIN_NOT_READY')
    const rollback = beta33Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 45
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.32-internal-code45-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA33_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta33Pin.sha256, 'INVALID_BETA33_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta33Pin.size, 'INVALID_BETA33_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta33Pin.releaseNotes), 'INVALID_BETA33_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta34') {
    requireThat(JSON.stringify(Object.keys(beta34Pin).sort()) === JSON.stringify([
      'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA34_ARTIFACT_PIN_NOT_READY')
    requireThat(beta34Pin.versionName === '1.0.0-beta.34' && beta34Pin.versionCode === 47
      && typeof beta34Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta34Pin.mobileCommit)
      && typeof beta34Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta34Pin.sourceFile)
      && typeof beta34Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta34Pin.sha256)
      && Number.isSafeInteger(beta34Pin.size) && beta34Pin.size >= 10000000 && beta34Pin.size <= 500000000
      && Array.isArray(beta34Pin.releaseNotes) && beta34Pin.releaseNotes.length === 6
      && beta34Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA34_ARTIFACT_PIN_NOT_READY')
    const rollback = beta34Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 46
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.33-internal-code46-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA34_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta34Pin.sha256, 'INVALID_BETA34_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta34Pin.size, 'INVALID_BETA34_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta34Pin.releaseNotes), 'INVALID_BETA34_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta35') {
    requireThat(JSON.stringify(Object.keys(beta35Pin).sort()) === JSON.stringify([
      'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA35_ARTIFACT_PIN_NOT_READY')
    requireThat(beta35Pin.versionName === '1.0.0-beta.35' && beta35Pin.versionCode === 48
      && typeof beta35Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta35Pin.mobileCommit)
      && typeof beta35Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta35Pin.sourceFile)
      && typeof beta35Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta35Pin.sha256)
      && Number.isSafeInteger(beta35Pin.size) && beta35Pin.size >= 10000000 && beta35Pin.size <= 500000000
      && Array.isArray(beta35Pin.releaseNotes) && beta35Pin.releaseNotes.length === 6
      && beta35Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA35_ARTIFACT_PIN_NOT_READY')
    const rollback = beta35Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 47
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.34-internal-code47-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA35_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta35Pin.sha256, 'INVALID_BETA35_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta35Pin.size, 'INVALID_BETA35_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta35Pin.releaseNotes), 'INVALID_BETA35_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta36') {
    requireThat(JSON.stringify(Object.keys(beta36Pin).sort()) === JSON.stringify([
      'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA36_ARTIFACT_PIN_NOT_READY')
    requireThat(beta36Pin.versionName === '1.0.0-beta.36' && beta36Pin.versionCode === 49
      && typeof beta36Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta36Pin.mobileCommit)
      && typeof beta36Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta36Pin.sourceFile)
      && typeof beta36Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta36Pin.sha256)
      && Number.isSafeInteger(beta36Pin.size) && beta36Pin.size >= 10000000 && beta36Pin.size <= 500000000
      && Array.isArray(beta36Pin.releaseNotes) && beta36Pin.releaseNotes.length === 6
      && beta36Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA36_ARTIFACT_PIN_NOT_READY')
    const rollback = beta36Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 48
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.35-internal-code48-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA36_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta36Pin.sha256, 'INVALID_BETA36_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta36Pin.size, 'INVALID_BETA36_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta36Pin.releaseNotes), 'INVALID_BETA36_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta37') {
    requireThat(JSON.stringify(Object.keys(beta37Pin).sort()) === JSON.stringify([
      'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA37_ARTIFACT_PIN_NOT_READY')
    requireThat(beta37Pin.versionName === '1.0.0-beta.37' && beta37Pin.versionCode === 50
      && typeof beta37Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta37Pin.mobileCommit)
      && typeof beta37Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta37Pin.sourceFile)
      && typeof beta37Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta37Pin.sha256)
      && Number.isSafeInteger(beta37Pin.size) && beta37Pin.size >= 10000000 && beta37Pin.size <= 500000000
      && Array.isArray(beta37Pin.releaseNotes) && beta37Pin.releaseNotes.length === 6
      && beta37Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA37_ARTIFACT_PIN_NOT_READY')
    const rollback = beta37Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 49
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.36-internal-code49-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA37_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta37Pin.sha256, 'INVALID_BETA37_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta37Pin.size, 'INVALID_BETA37_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta37Pin.releaseNotes), 'INVALID_BETA37_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta38') {
    requireThat(JSON.stringify(Object.keys(beta38Pin).sort()) === JSON.stringify([
      'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA38_ARTIFACT_PIN_NOT_READY')
    requireThat(beta38Pin.versionName === '1.0.0-beta.38' && beta38Pin.versionCode === 51
      && typeof beta38Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta38Pin.mobileCommit)
      && typeof beta38Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta38Pin.sourceFile)
      && typeof beta38Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta38Pin.sha256)
      && Number.isSafeInteger(beta38Pin.size) && beta38Pin.size >= 10000000 && beta38Pin.size <= 500000000
      && Array.isArray(beta38Pin.releaseNotes) && beta38Pin.releaseNotes.length === 6
      && beta38Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA38_ARTIFACT_PIN_NOT_READY')
    const rollback = beta38Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 50
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.37-internal-code50-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA38_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta38Pin.sha256, 'INVALID_BETA38_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta38Pin.size, 'INVALID_BETA38_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta38Pin.releaseNotes), 'INVALID_BETA38_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta39') {
    requireThat(JSON.stringify(Object.keys(beta39Pin).sort()) === JSON.stringify([
      'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA39_ARTIFACT_PIN_NOT_READY')
    requireThat(beta39Pin.versionName === '1.0.0-beta.39' && beta39Pin.versionCode === 52
      && typeof beta39Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta39Pin.mobileCommit)
      && typeof beta39Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta39Pin.sourceFile)
      && typeof beta39Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta39Pin.sha256)
      && Number.isSafeInteger(beta39Pin.size) && beta39Pin.size >= 10000000 && beta39Pin.size <= 500000000
      && Array.isArray(beta39Pin.releaseNotes) && beta39Pin.releaseNotes.length === 6
      && beta39Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA39_ARTIFACT_PIN_NOT_READY')
    const rollback = beta39Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 51
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.38-internal-code51-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA39_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta39Pin.sha256, 'INVALID_BETA39_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta39Pin.size, 'INVALID_BETA39_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta39Pin.releaseNotes), 'INVALID_BETA39_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta40') {
    requireThat(JSON.stringify(Object.keys(beta40Pin).sort()) === JSON.stringify([
      'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA40_ARTIFACT_PIN_NOT_READY')
    requireThat(beta40Pin.versionName === '1.0.0-beta.40' && beta40Pin.versionCode === 53
      && typeof beta40Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta40Pin.mobileCommit)
      && typeof beta40Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta40Pin.sourceFile)
      && typeof beta40Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta40Pin.sha256)
      && Number.isSafeInteger(beta40Pin.size) && beta40Pin.size >= 10000000 && beta40Pin.size <= 500000000
      && Array.isArray(beta40Pin.releaseNotes) && beta40Pin.releaseNotes.length === 6
      && beta40Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA40_ARTIFACT_PIN_NOT_READY')
    const rollback = beta40Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 52
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.39-internal-code52-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA40_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta40Pin.sha256, 'INVALID_BETA40_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta40Pin.size, 'INVALID_BETA40_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta40Pin.releaseNotes), 'INVALID_BETA40_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta41') {
    requireThat(JSON.stringify(Object.keys(beta41Pin).sort()) === JSON.stringify([
      'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA41_ARTIFACT_PIN_NOT_READY')
    requireThat(beta41Pin.versionName === '1.0.0-beta.41' && beta41Pin.versionCode === 54
      && typeof beta41Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta41Pin.mobileCommit)
      && typeof beta41Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta41Pin.sourceFile)
      && typeof beta41Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta41Pin.sha256)
      && Number.isSafeInteger(beta41Pin.size) && beta41Pin.size >= 10000000 && beta41Pin.size <= 500000000
      && Array.isArray(beta41Pin.releaseNotes) && beta41Pin.releaseNotes.length === 6
      && beta41Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA41_ARTIFACT_PIN_NOT_READY')
    const rollback = beta41Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 53
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.40-internal-code53-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA41_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta41Pin.sha256, 'INVALID_BETA41_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta41Pin.size, 'INVALID_BETA41_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta41Pin.releaseNotes), 'INVALID_BETA41_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta43') {
    requireThat(JSON.stringify(Object.keys(beta43Pin).sort()) === JSON.stringify([
      'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA43_ARTIFACT_PIN_NOT_READY')
    requireThat(beta43Pin.versionName === '1.0.0-beta.43' && beta43Pin.versionCode === 56
      && typeof beta43Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta43Pin.mobileCommit)
      && typeof beta43Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta43Pin.sourceFile)
      && typeof beta43Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta43Pin.sha256)
      && Number.isSafeInteger(beta43Pin.size) && beta43Pin.size >= 10000000 && beta43Pin.size <= 500000000
      && Array.isArray(beta43Pin.releaseNotes) && beta43Pin.releaseNotes.length === 6
      && beta43Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA43_ARTIFACT_PIN_NOT_READY')
    const rollback = beta43Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 54
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.41-internal-code54-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA43_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta43Pin.sha256, 'INVALID_BETA43_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta43Pin.size, 'INVALID_BETA43_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta43Pin.releaseNotes), 'INVALID_BETA43_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta44') {
    requireThat(JSON.stringify(Object.keys(beta44Pin).sort()) === JSON.stringify([
      'builtSource', 'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA44_ARTIFACT_PIN_NOT_READY')
    requireThat(beta44Pin.versionName === '1.0.0-beta.44' && beta44Pin.versionCode === 57
      && typeof beta44Pin.builtSource === 'string' && /^[a-f0-9]{40}$/.test(beta44Pin.builtSource)
      && typeof beta44Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta44Pin.mobileCommit)
      && typeof beta44Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta44Pin.sourceFile)
      && typeof beta44Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta44Pin.sha256)
      && Number.isSafeInteger(beta44Pin.size) && beta44Pin.size >= 10000000 && beta44Pin.size <= 500000000
      && Array.isArray(beta44Pin.releaseNotes) && beta44Pin.releaseNotes.length === 6
      && beta44Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA44_ARTIFACT_PIN_NOT_READY')
    const rollback = beta44Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 56
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.43-internal-code56-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA44_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta44Pin.sha256, 'INVALID_BETA44_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta44Pin.size, 'INVALID_BETA44_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta44Pin.releaseNotes), 'INVALID_BETA44_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta45') {
    requireThat(JSON.stringify(Object.keys(beta45Pin).sort()) === JSON.stringify([
      'builtSource', 'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA45_ARTIFACT_PIN_NOT_READY')
    requireThat(beta45Pin.versionName === '1.0.0-beta.45' && beta45Pin.versionCode === 58
      && typeof beta45Pin.builtSource === 'string' && /^[a-f0-9]{40}$/.test(beta45Pin.builtSource) && beta45Pin.builtSource === beta45Pin.mobileCommit
      && typeof beta45Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta45Pin.mobileCommit)
      && typeof beta45Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta45Pin.sourceFile)
      && typeof beta45Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta45Pin.sha256)
      && Number.isSafeInteger(beta45Pin.size) && beta45Pin.size >= 10000000 && beta45Pin.size <= 500000000
      && Array.isArray(beta45Pin.releaseNotes) && beta45Pin.releaseNotes.length === 6
      && beta45Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA45_ARTIFACT_PIN_NOT_READY')
    const rollback = beta45Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 57
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.44-internal-code57-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA45_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta45Pin.sha256, 'INVALID_BETA45_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta45Pin.size, 'INVALID_BETA45_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta45Pin.releaseNotes), 'INVALID_BETA45_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta46') {
    requireThat(JSON.stringify(Object.keys(beta46Pin).sort()) === JSON.stringify([
      'builtSource', 'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA46_ARTIFACT_PIN_NOT_READY')
    requireThat(beta46Pin.versionName === '1.0.0-beta.46' && beta46Pin.versionCode === 59
      && typeof beta46Pin.builtSource === 'string' && /^[a-f0-9]{40}$/.test(beta46Pin.builtSource) && beta46Pin.builtSource === beta46Pin.mobileCommit
      && typeof beta46Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta46Pin.mobileCommit)
      && typeof beta46Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta46Pin.sourceFile)
      && typeof beta46Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta46Pin.sha256)
      && Number.isSafeInteger(beta46Pin.size) && beta46Pin.size >= 10000000 && beta46Pin.size <= 500000000
      && Array.isArray(beta46Pin.releaseNotes) && beta46Pin.releaseNotes.length === 6
      && beta46Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA46_ARTIFACT_PIN_NOT_READY')
    const rollback = beta46Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 58
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.45-internal-code58-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA46_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta46Pin.sha256, 'INVALID_BETA46_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta46Pin.size, 'INVALID_BETA46_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta46Pin.releaseNotes), 'INVALID_BETA46_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta47') {
    requireThat(JSON.stringify(Object.keys(beta47Pin).sort()) === JSON.stringify([
      'builtSource', 'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA47_ARTIFACT_PIN_NOT_READY')
    requireThat(beta47Pin.versionName === '1.0.0-beta.47' && beta47Pin.versionCode === 60
      && typeof beta47Pin.builtSource === 'string' && /^[a-f0-9]{40}$/.test(beta47Pin.builtSource) && beta47Pin.builtSource === beta47Pin.mobileCommit
      && typeof beta47Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta47Pin.mobileCommit)
      && typeof beta47Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta47Pin.sourceFile)
      && typeof beta47Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta47Pin.sha256)
      && Number.isSafeInteger(beta47Pin.size) && beta47Pin.size >= 10000000 && beta47Pin.size <= 500000000
      && Array.isArray(beta47Pin.releaseNotes) && beta47Pin.releaseNotes.length === 6
      && beta47Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA47_ARTIFACT_PIN_NOT_READY')
    const rollback = beta47Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 59
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.46-internal-code59-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA47_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta47Pin.sha256, 'INVALID_BETA47_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta47Pin.size, 'INVALID_BETA47_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta47Pin.releaseNotes), 'INVALID_BETA47_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta48') {
    requireThat(JSON.stringify(Object.keys(beta48Pin).sort()) === JSON.stringify([
      'builtSource', 'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA48_ARTIFACT_PIN_NOT_READY')
    requireThat(beta48Pin.versionName === '1.0.0-beta.48' && beta48Pin.versionCode === 61
      && typeof beta48Pin.builtSource === 'string' && /^[a-f0-9]{40}$/.test(beta48Pin.builtSource) && beta48Pin.builtSource === beta48Pin.mobileCommit
      && typeof beta48Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta48Pin.mobileCommit)
      && typeof beta48Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta48Pin.sourceFile)
      && typeof beta48Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta48Pin.sha256)
      && Number.isSafeInteger(beta48Pin.size) && beta48Pin.size >= 10000000 && beta48Pin.size <= 500000000
      && Array.isArray(beta48Pin.releaseNotes) && beta48Pin.releaseNotes.length === 6
      && beta48Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA48_ARTIFACT_PIN_NOT_READY')
    const rollback = beta48Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 60
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.47-internal-code60-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA48_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta48Pin.sha256, 'INVALID_BETA48_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta48Pin.size, 'INVALID_BETA48_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta48Pin.releaseNotes), 'INVALID_BETA48_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta49') {
    requireThat(JSON.stringify(Object.keys(beta49Pin).sort()) === JSON.stringify([
      'builtSource', 'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA49_ARTIFACT_PIN_NOT_READY')
    requireThat(beta49Pin.versionName === '1.0.0-beta.49' && beta49Pin.versionCode === 62
      && typeof beta49Pin.builtSource === 'string' && /^[a-f0-9]{40}$/.test(beta49Pin.builtSource) && beta49Pin.builtSource === beta49Pin.mobileCommit
      && typeof beta49Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta49Pin.mobileCommit)
      && typeof beta49Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta49Pin.sourceFile)
      && typeof beta49Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta49Pin.sha256)
      && Number.isSafeInteger(beta49Pin.size) && beta49Pin.size >= 10000000 && beta49Pin.size <= 500000000
      && Array.isArray(beta49Pin.releaseNotes) && beta49Pin.releaseNotes.length === 6
      && beta49Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA49_ARTIFACT_PIN_NOT_READY')
    const rollback = beta49Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 61
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.48-internal-code61-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA49_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta49Pin.sha256, 'INVALID_BETA49_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta49Pin.size, 'INVALID_BETA49_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta49Pin.releaseNotes), 'INVALID_BETA49_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta50') {
    requireThat(JSON.stringify(Object.keys(beta50Pin).sort()) === JSON.stringify([
      'builtSource', 'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA50_ARTIFACT_PIN_NOT_READY')
    requireThat(beta50Pin.versionName === '1.0.0-beta.50' && beta50Pin.versionCode === 63
      && typeof beta50Pin.builtSource === 'string' && /^[a-f0-9]{40}$/.test(beta50Pin.builtSource) && beta50Pin.builtSource === beta50Pin.mobileCommit
      && typeof beta50Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta50Pin.mobileCommit)
      && typeof beta50Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta50Pin.sourceFile)
      && typeof beta50Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta50Pin.sha256)
      && Number.isSafeInteger(beta50Pin.size) && beta50Pin.size >= 10000000 && beta50Pin.size <= 500000000
      && Array.isArray(beta50Pin.releaseNotes) && beta50Pin.releaseNotes.length === 6
      && beta50Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA50_ARTIFACT_PIN_NOT_READY')
    const rollback = beta50Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 62
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.49-internal-code62-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA50_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta50Pin.sha256, 'INVALID_BETA50_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta50Pin.size, 'INVALID_BETA50_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta50Pin.releaseNotes), 'INVALID_BETA50_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta51') {
    requireThat(JSON.stringify(Object.keys(beta51Pin).sort()) === JSON.stringify([
      'builtSource', 'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA51_ARTIFACT_PIN_NOT_READY')
    requireThat(beta51Pin.versionName === '1.0.0-beta.51' && beta51Pin.versionCode === 64
      && typeof beta51Pin.builtSource === 'string' && /^[a-f0-9]{40}$/.test(beta51Pin.builtSource) && beta51Pin.builtSource === beta51Pin.mobileCommit
      && typeof beta51Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta51Pin.mobileCommit)
      && typeof beta51Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta51Pin.sourceFile)
      && typeof beta51Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta51Pin.sha256)
      && Number.isSafeInteger(beta51Pin.size) && beta51Pin.size >= 10000000 && beta51Pin.size <= 500000000
      && Array.isArray(beta51Pin.releaseNotes) && beta51Pin.releaseNotes.length === 6
      && beta51Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA51_ARTIFACT_PIN_NOT_READY')
    const rollback = beta51Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 63
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.50-internal-code63-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA51_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta51Pin.sha256, 'INVALID_BETA51_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta51Pin.size, 'INVALID_BETA51_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta51Pin.releaseNotes), 'INVALID_BETA51_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta52') {
    requireThat(JSON.stringify(Object.keys(beta52Pin).sort()) === JSON.stringify([
      'builtSource', 'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA52_ARTIFACT_PIN_NOT_READY')
    requireThat(beta52Pin.versionName === '1.0.0-beta.52' && beta52Pin.versionCode === 65
      && typeof beta52Pin.builtSource === 'string' && /^[a-f0-9]{40}$/.test(beta52Pin.builtSource) && beta52Pin.builtSource === beta52Pin.mobileCommit
      && typeof beta52Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta52Pin.mobileCommit)
      && typeof beta52Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta52Pin.sourceFile)
      && typeof beta52Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta52Pin.sha256)
      && Number.isSafeInteger(beta52Pin.size) && beta52Pin.size >= 10000000 && beta52Pin.size <= 500000000
      && Array.isArray(beta52Pin.releaseNotes) && beta52Pin.releaseNotes.length === 6
      && beta52Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA52_ARTIFACT_PIN_NOT_READY')
    const rollback = beta52Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 64
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.51-internal-code64-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA52_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta52Pin.sha256, 'INVALID_BETA52_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta52Pin.size, 'INVALID_BETA52_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta52Pin.releaseNotes), 'INVALID_BETA52_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta53') {
    requireThat(JSON.stringify(Object.keys(beta53Pin).sort()) === JSON.stringify([
      'builtSource', 'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA53_ARTIFACT_PIN_NOT_READY')
    requireThat(beta53Pin.versionName === '1.0.0-beta.53' && beta53Pin.versionCode === 66
      && typeof beta53Pin.builtSource === 'string' && /^[a-f0-9]{40}$/.test(beta53Pin.builtSource) && beta53Pin.builtSource === beta53Pin.mobileCommit
      && typeof beta53Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta53Pin.mobileCommit)
      && typeof beta53Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta53Pin.sourceFile)
      && typeof beta53Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta53Pin.sha256)
      && Number.isSafeInteger(beta53Pin.size) && beta53Pin.size >= 10000000 && beta53Pin.size <= 500000000
      && Array.isArray(beta53Pin.releaseNotes) && beta53Pin.releaseNotes.length === 6
      && beta53Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA53_ARTIFACT_PIN_NOT_READY')
    const rollback = beta53Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 65
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.52-internal-code65-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA53_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta53Pin.sha256, 'INVALID_BETA53_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta53Pin.size, 'INVALID_BETA53_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta53Pin.releaseNotes), 'INVALID_BETA53_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta54') {
    requireThat(JSON.stringify(Object.keys(beta54Pin).sort()) === JSON.stringify([
      'builtSource', 'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA54_ARTIFACT_PIN_NOT_READY')
    requireThat(beta54Pin.versionName === '1.0.0-beta.54' && beta54Pin.versionCode === 67
      && typeof beta54Pin.builtSource === 'string' && /^[a-f0-9]{40}$/.test(beta54Pin.builtSource) && beta54Pin.builtSource === beta54Pin.mobileCommit
      && typeof beta54Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta54Pin.mobileCommit)
      && typeof beta54Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta54Pin.sourceFile)
      && typeof beta54Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta54Pin.sha256)
      && Number.isSafeInteger(beta54Pin.size) && beta54Pin.size >= 10000000 && beta54Pin.size <= 500000000
      && Array.isArray(beta54Pin.releaseNotes) && beta54Pin.releaseNotes.length === 6
      && beta54Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA54_ARTIFACT_PIN_NOT_READY')
    const rollback = beta54Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 66
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.53-internal-code66-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA54_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta54Pin.sha256, 'INVALID_BETA54_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta54Pin.size, 'INVALID_BETA54_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta54Pin.releaseNotes), 'INVALID_BETA54_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta55') {
    requireThat(JSON.stringify(Object.keys(beta55Pin).sort()) === JSON.stringify([
      'builtSource', 'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA55_ARTIFACT_PIN_NOT_READY')
    requireThat(beta55Pin.versionName === '1.0.0-beta.55' && beta55Pin.versionCode === 68
      && typeof beta55Pin.builtSource === 'string' && /^[a-f0-9]{40}$/.test(beta55Pin.builtSource) && beta55Pin.builtSource === beta55Pin.mobileCommit
      && typeof beta55Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta55Pin.mobileCommit)
      && typeof beta55Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta55Pin.sourceFile)
      && typeof beta55Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta55Pin.sha256)
      && Number.isSafeInteger(beta55Pin.size) && beta55Pin.size >= 10000000 && beta55Pin.size <= 500000000
      && Array.isArray(beta55Pin.releaseNotes) && beta55Pin.releaseNotes.length === 6
      && beta55Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA55_ARTIFACT_PIN_NOT_READY')
    const rollback = beta55Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 67
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.54-internal-code67-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA55_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta55Pin.sha256, 'INVALID_BETA55_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta55Pin.size, 'INVALID_BETA55_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta55Pin.releaseNotes), 'INVALID_BETA55_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta56') {
    requireThat(JSON.stringify(Object.keys(beta56Pin).sort()) === JSON.stringify([
      'builtSource', 'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA56_ARTIFACT_PIN_NOT_READY')
    requireThat(beta56Pin.versionName === '1.0.0-beta.56' && beta56Pin.versionCode === 69
      && typeof beta56Pin.builtSource === 'string' && /^[a-f0-9]{40}$/.test(beta56Pin.builtSource) && beta56Pin.builtSource === beta56Pin.mobileCommit
      && typeof beta56Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta56Pin.mobileCommit)
      && typeof beta56Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta56Pin.sourceFile)
      && typeof beta56Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta56Pin.sha256)
      && Number.isSafeInteger(beta56Pin.size) && beta56Pin.size >= 10000000 && beta56Pin.size <= 500000000
      && Array.isArray(beta56Pin.releaseNotes) && beta56Pin.releaseNotes.length === 6
      && beta56Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA56_ARTIFACT_PIN_NOT_READY')
    const rollback = beta56Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 68
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.55-internal-code68-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA56_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta56Pin.sha256, 'INVALID_BETA56_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta56Pin.size, 'INVALID_BETA56_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta56Pin.releaseNotes), 'INVALID_BETA56_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta57') {
    requireThat(JSON.stringify(Object.keys(beta57Pin).sort()) === JSON.stringify([
      'builtSource', 'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA57_ARTIFACT_PIN_NOT_READY')
    requireThat(beta57Pin.versionName === '1.0.0-beta.57' && beta57Pin.versionCode === 70
      && typeof beta57Pin.builtSource === 'string' && /^[a-f0-9]{40}$/.test(beta57Pin.builtSource) && beta57Pin.builtSource === beta57Pin.mobileCommit
      && typeof beta57Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta57Pin.mobileCommit)
      && typeof beta57Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta57Pin.sourceFile)
      && typeof beta57Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta57Pin.sha256)
      && Number.isSafeInteger(beta57Pin.size) && beta57Pin.size >= 10000000 && beta57Pin.size <= 500000000
      && Array.isArray(beta57Pin.releaseNotes) && beta57Pin.releaseNotes.length === 6
      && beta57Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA57_ARTIFACT_PIN_NOT_READY')
    const rollback = beta57Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 69
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.56-internal-code69-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA57_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta57Pin.sha256, 'INVALID_BETA57_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta57Pin.size, 'INVALID_BETA57_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta57Pin.releaseNotes), 'INVALID_BETA57_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta58') {
    requireThat(JSON.stringify(Object.keys(beta58Pin).sort()) === JSON.stringify([
      'builtSource', 'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA58_ARTIFACT_PIN_NOT_READY')
    requireThat(beta58Pin.versionName === '1.0.0-beta.58' && beta58Pin.versionCode === 71
      && typeof beta58Pin.builtSource === 'string' && /^[a-f0-9]{40}$/.test(beta58Pin.builtSource) && beta58Pin.builtSource === beta58Pin.mobileCommit
      && typeof beta58Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta58Pin.mobileCommit)
      && typeof beta58Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta58Pin.sourceFile)
      && typeof beta58Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta58Pin.sha256)
      && Number.isSafeInteger(beta58Pin.size) && beta58Pin.size >= 10000000 && beta58Pin.size <= 500000000
      && Array.isArray(beta58Pin.releaseNotes) && beta58Pin.releaseNotes.length === 6
      && beta58Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA58_ARTIFACT_PIN_NOT_READY')
    const rollback = beta58Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 70
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.57-internal-code70-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA58_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta58Pin.sha256, 'INVALID_BETA58_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta58Pin.size, 'INVALID_BETA58_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta58Pin.releaseNotes), 'INVALID_BETA58_RELEASE_NOTES')
  }
  if (releaseCandidate === 'beta59') {
    requireThat(JSON.stringify(Object.keys(beta59Pin).sort()) === JSON.stringify([
      'builtSource', 'mobileCommit', 'releaseNotes', 'rollback', 'sha256', 'size', 'sourceFile', 'versionCode', 'versionName',
    ]), 'BETA59_ARTIFACT_PIN_NOT_READY')
    requireThat(beta59Pin.versionName === '1.0.0-beta.59' && beta59Pin.versionCode === 72
      && typeof beta59Pin.builtSource === 'string' && /^[a-f0-9]{40}$/.test(beta59Pin.builtSource) && beta59Pin.builtSource === beta59Pin.mobileCommit
      && typeof beta59Pin.mobileCommit === 'string' && /^[a-f0-9]{40}$/i.test(beta59Pin.mobileCommit)
      && typeof beta59Pin.sourceFile === 'string' && /^ECFC-[A-Za-z0-9.-]+\.apk$/.test(beta59Pin.sourceFile)
      && typeof beta59Pin.sha256 === 'string' && /^[A-F0-9]{64}$/.test(beta59Pin.sha256)
      && Number.isSafeInteger(beta59Pin.size) && beta59Pin.size >= 10000000 && beta59Pin.size <= 500000000
      && Array.isArray(beta59Pin.releaseNotes) && beta59Pin.releaseNotes.length === 6
      && beta59Pin.releaseNotes.every((note) => typeof note === 'string' && note.length > 0 && note.length <= 500),
    'BETA59_ARTIFACT_PIN_NOT_READY')
    const rollback = beta59Pin.rollback
    requireThat(rollback && typeof rollback === 'object' && !Array.isArray(rollback)
      && JSON.stringify(Object.keys(rollback).sort()) === JSON.stringify(['objectKey', 'sha256', 'size', 'versionCode'])
      && rollback.versionCode === 71
      && typeof rollback.objectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.58-internal-code71-[a-f0-9]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(rollback.objectKey)
      && typeof rollback.sha256 === 'string' && /^[A-F0-9]{64}$/.test(rollback.sha256)
      && Number.isSafeInteger(rollback.size) && rollback.size >= 10000000 && rollback.size <= 500000000,
    'BETA59_ROLLBACK_PIN_INVALID')
    requireThat(metadata.ANDROID_APK_SHA256 === beta59Pin.sha256, 'INVALID_BETA59_APK_SHA256')
    requireThat(metadata.ANDROID_APK_SIZE === beta59Pin.size, 'INVALID_BETA59_APK_SIZE')
    requireThat(JSON.stringify(notes) === JSON.stringify(beta59Pin.releaseNotes), 'INVALID_BETA59_RELEASE_NOTES')
  }
}

function validateExpectedCurrentMetadata(source, expectedCurrentMetadata) {
  if (expectedCurrentMetadata === undefined || expectedCurrentMetadata === null) return
  requireThat(expectedCurrentMetadata && typeof expectedCurrentMetadata === 'object' && !Array.isArray(expectedCurrentMetadata), 'INVALID_EXPECTED_ANDROID_METADATA')
  const expectedKeys = Object.keys(expectedCurrentMetadata).sort()
  const publicMetadataKeys = [
    'ANDROID_VERSION_NAME',
    'ANDROID_VERSION_CODE',
    'ANDROID_MINIMUM_VERSION_CODE',
    'ANDROID_FORCE_UPDATE',
    'ANDROID_APK_SHA256',
    'ANDROID_APK_SIZE',
    'ANDROID_RELEASE_NOTES',
    'ANDROID_PUBLISHED_AT',
  ].sort()
  requireThat(JSON.stringify(expectedKeys) === JSON.stringify(publicMetadataKeys), 'INVALID_EXPECTED_ANDROID_METADATA_KEYS')
  const current = dotenv.parse(source)
  for (const key of METADATA_KEYS) {
    if (!(key in expectedCurrentMetadata)) continue
    const expected = expectedCurrentMetadata[key]
    requireThat(typeof expected === 'string' || typeof expected === 'number' || typeof expected === 'boolean' || (key === 'ANDROID_RELEASE_NOTES' && Array.isArray(expected)), 'INVALID_EXPECTED_ANDROID_METADATA_VALUE')
    if (key === 'ANDROID_RELEASE_NOTES') {
      let actualNotes
      let expectedNotes
      try {
        actualNotes = JSON.parse(current[key] || '')
        expectedNotes = Array.isArray(expected) ? expected : JSON.parse(String(expected))
      } catch { throw new Error('ANDROID_BASELINE_MISMATCH:ANDROID_RELEASE_NOTES') }
      if (Array.isArray(actualNotes)) actualNotes = actualNotes.map((note) => typeof note === 'string' ? note.trim() : note)
      if (Array.isArray(expectedNotes)) expectedNotes = expectedNotes.map((note) => typeof note === 'string' ? note.trim() : note)
      requireThat(JSON.stringify(actualNotes) === JSON.stringify(expectedNotes), 'ANDROID_BASELINE_MISMATCH:ANDROID_RELEASE_NOTES')
      continue
    }
    if (key === 'ANDROID_PUBLISHED_AT') {
      const actualTimestamp = Date.parse(current[key] || '')
      const expectedTimestamp = Date.parse(String(expected))
      requireThat(Number.isFinite(actualTimestamp) && actualTimestamp === expectedTimestamp, `ANDROID_BASELINE_MISMATCH:${key}`)
      continue
    }
    requireThat(current[key] === String(expected), `ANDROID_BASELINE_MISMATCH:${key}`)
  }
  if (String(expectedCurrentMetadata.ANDROID_VERSION_CODE) === '30') {
    requireThat(/^android\/releases\/ECFC-1\.0\.0-beta\.21-release-beta21-rc10-\d{8}-\d{6}\.apk$/.test(current.ANDROID_APK_COS_KEY || ''), 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
  }
  if (String(expectedCurrentMetadata.ANDROID_VERSION_CODE) === '31') {
    requireThat(/^android\/releases\/ECFC-1\.0\.0-beta\.21-release-beta21-rc11-\d{8}-\d{6}-run\d+-attempt[1-9]\d*\.apk$/.test(current.ANDROID_APK_COS_KEY || ''), 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
  }
  if (String(expectedCurrentMetadata.ANDROID_VERSION_CODE) === '32') {
    requireThat(current.ANDROID_APK_COS_KEY === CODE32_ROLLBACK_OBJECT_KEY, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
  }
}

function validateProductionRelease(appDir, expectedProductionSha) {
  requireThat(/^[0-9a-f]{40}$/.test(expectedProductionSha), 'INVALID_EXPECTED_PRODUCTION_SHA')
  const root = path.resolve(appDir)
  const currentLink = path.join(root, 'current')
  const releasesDir = path.join(root, 'releases')
  const currentStat = lstatSync(currentLink)
  requireThat(currentStat.isSymbolicLink(), 'PRODUCTION_CURRENT_NOT_SYMLINK')
  const currentRealPath = realpathSync(currentLink)
  const releasesRealPath = realpathSync(releasesDir)
  requireThat(currentRealPath.startsWith(`${releasesRealPath}${path.sep}`), 'PRODUCTION_CURRENT_OUTSIDE_RELEASES')
  const deployedSha = readFileSync(path.join(currentRealPath, '.deployed-sha'), 'utf8').trim()
  requireThat(/^[0-9a-f]{40}$/.test(deployedSha) && deployedSha === expectedProductionSha, 'PRODUCTION_SHA_MISMATCH')
}

function replaceMetadataLines(source, metadata) {
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  const hadTrailingNewline = source.endsWith('\n') || source.endsWith('\r')
  const lines = source.split(/\r?\n/)
  if (hadTrailingNewline) lines.pop()
  const positions = new Map(METADATA_KEYS.map((key) => [key, []]))
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(/^(\s*(?:export\s+)?)(ANDROID_[A-Z0-9_]+)\s*=/)
    if (!match || !positions.has(match[2])) continue
    positions.get(match[2]).push(index)
  }
  for (const [key, found] of positions) requireThat(found.length <= 1, `DUPLICATE_ENV_KEY:${key}`)
  for (const key of METADATA_KEYS) {
    // dotenv treats JSON.stringify's outer double quotes as an env quoting
    // layer, leaving the JSON's escaped quotes behind after parsing. Store
    // values in single quotes and encode apostrophes as JSON unicode escapes;
    // this preserves the exact JSON value while keeping # and quotes safe.
    const encodedValue = `'${String(metadata[key]).replaceAll("'", '\\u0027')}'`
    const found = positions.get(key)
    if (found.length === 1) {
      const index = found[0]
      const prefix = lines[index].match(/^(\s*(?:export\s+)?)/)[1]
      lines[index] = `${prefix}${key}=${encodedValue}`
    } else {
      lines.push(`${key}=${encodedValue}`)
    }
  }
  return `${lines.join(newline)}${hadTrailingNewline ? newline : ''}`
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

function writeAtomically(targetPath, contents, originalStat) {
  const tempPath = `${targetPath}.android-release-${process.pid}-${randomUUID()}.tmp`
  let fd
  try {
    fd = openSync(tempPath, 'wx', originalStat.mode & 0o777)
    writeFileSync(fd, contents, 'utf8')
    fsyncSync(fd)
    if (typeof process.getuid === 'function' && typeof process.getgid === 'function') {
      requireThat(originalStat.uid === process.getuid(), 'ENV_FILE_OWNER_MISMATCH')
      chownSync(tempPath, originalStat.uid, originalStat.gid)
    }
    chmodSync(tempPath, originalStat.mode & 0o777)
    closeSync(fd)
    fd = undefined
    renameSync(tempPath, targetPath)
  } catch (error) {
    if (fd !== undefined) closeSync(fd)
    try { unlinkSync(tempPath) } catch {}
    throw error
  }
}

function createProtectedBackup(sharedDir, envPath, originalStat, originalContents, timestamp) {
  const backupDir = path.join(sharedDir, '.env-backups')
  if (!existsSync(backupDir)) mkdirSync(backupDir, { mode: 0o700 })
  const backupStat = lstatSync(backupDir)
  requireThat(backupStat.isDirectory() && !backupStat.isSymbolicLink(), 'UNSAFE_BACKUP_DIRECTORY')
  chmodSync(backupDir, 0o700)
  if (process.platform !== 'win32') requireThat((lstatSync(backupDir).mode & 0o077) === 0, 'UNPROTECTED_BACKUP_DIRECTORY')

  const stamp = timestamp.toISOString().replace(/[:.]/g, '-')
  const backupPath = path.join(backupDir, `android-release-${stamp}-${randomUUID()}.env`)
  copyFileSync(envPath, backupPath, 1)
  chmodSync(backupPath, 0o600)
  if (typeof process.getuid === 'function' && typeof process.getgid === 'function') {
    requireThat(originalStat.uid === process.getuid(), 'ENV_FILE_OWNER_MISMATCH')
    chownSync(backupPath, originalStat.uid, originalStat.gid)
  }
  const copied = readFileSync(backupPath)
  requireThat(sha256(copied) === sha256(originalContents), 'BACKUP_VERIFICATION_FAILED')
  return backupPath
}

export function configureAndroidVersionEnv({ appDir, expectedProductionSha, metadata, expectedCurrentMetadata, rc13Pin, rc14Pin, beta22Pin, beta23Pin, beta24Pin, beta26Pin, beta27Pin, beta28Pin, beta29Pin, beta30Pin, beta31Pin, beta32Pin, beta33Pin, beta34Pin, beta35Pin, beta36Pin, beta37Pin, beta38Pin, beta39Pin, beta40Pin, beta41Pin, beta43Pin, beta44Pin, beta45Pin, beta46Pin, beta47Pin, beta48Pin, beta49Pin, beta50Pin, beta51Pin, beta52Pin, beta53Pin, beta54Pin, beta55Pin, beta56Pin, beta57Pin, beta58Pin, beta59Pin, now = new Date() }) {
  validateMetadata(metadata, rc13Pin, rc14Pin, beta22Pin, beta23Pin, beta24Pin, beta26Pin, beta27Pin, beta28Pin, beta29Pin, beta30Pin, beta31Pin, beta32Pin, beta33Pin, beta34Pin, beta35Pin, beta36Pin, beta37Pin, beta38Pin, beta39Pin, beta40Pin, beta41Pin, beta43Pin, beta44Pin, beta45Pin, beta46Pin, beta47Pin, beta48Pin, beta49Pin, beta50Pin, beta51Pin, beta52Pin, beta53Pin, beta54Pin, beta55Pin, beta56Pin, beta57Pin, beta58Pin, beta59Pin)
  if (metadata.ANDROID_VERSION_CODE === 33) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 32
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === RC12_APK_SHA256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === RC12_APK_SIZE, 'RC13_CODE32_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 34) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 33
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === RC13_APK_SHA256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === RC13_APK_SIZE, 'RC14_CODE33_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 35) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 34
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.21'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === RC14_APK_SHA256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === RC14_APK_SIZE, 'BETA22_CODE34_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 36) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 35
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.22'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === BETA22_APK_SHA256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === BETA22_APK_SIZE, 'BETA23_CODE35_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 37) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 36
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.23'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === BETA23_APK_SHA256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === BETA23_APK_SIZE, 'BETA24_CODE36_CAS_BASELINE_REQUIRED')
  }
  // Beta.25 was built but never published, so code 38 was skipped: the live
  // baseline for code 39 is still code 37, recorded in the pin's rollback block.
  if (metadata.ANDROID_VERSION_CODE === 39) {
    requireThat(beta26Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 37
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.24'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta26Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta26Pin.rollback.size, 'BETA26_CODE37_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 40) {
    requireThat(beta27Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 39
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.26'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta27Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta27Pin.rollback.size, 'BETA27_CODE39_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 41) {
    requireThat(beta28Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 40
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.27'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta28Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta28Pin.rollback.size, 'BETA28_CODE40_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 42) {
    requireThat(beta29Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 41
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.28'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta29Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta29Pin.rollback.size, 'BETA29_CODE41_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 43) {
    requireThat(beta30Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 42
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.29'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta30Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta30Pin.rollback.size, 'BETA30_CODE42_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 44) {
    requireThat(beta31Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 43
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.30'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta31Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta31Pin.rollback.size, 'BETA31_CODE43_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 45) {
    requireThat(beta32Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 44
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.31'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta32Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta32Pin.rollback.size, 'BETA32_CODE44_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 46) {
    requireThat(beta33Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 45
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.32'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta33Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta33Pin.rollback.size, 'BETA33_CODE45_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 47) {
    requireThat(beta34Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 46
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.33'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta34Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta34Pin.rollback.size, 'BETA34_CODE46_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 48) {
    requireThat(beta35Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 47
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.34'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta35Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta35Pin.rollback.size, 'BETA35_CODE47_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 49) {
    requireThat(beta36Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 48
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.35'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta36Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta36Pin.rollback.size, 'BETA36_CODE48_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 50) {
    requireThat(beta37Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 49
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.36'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta37Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta37Pin.rollback.size, 'BETA37_CODE49_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 51) {
    requireThat(beta38Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 50
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.37'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta38Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta38Pin.rollback.size, 'BETA38_CODE50_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 52) {
    requireThat(beta39Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 51
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.38'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta39Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta39Pin.rollback.size, 'BETA39_CODE51_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 53) {
    requireThat(beta40Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 52
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.39'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta40Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta40Pin.rollback.size, 'BETA40_CODE52_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 54) {
    requireThat(beta41Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 53
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.40'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta41Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta41Pin.rollback.size, 'BETA41_CODE53_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 56) {
    requireThat(beta43Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 54
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.41'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta43Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta43Pin.rollback.size, 'BETA43_CODE54_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 57) {
    requireThat(beta44Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 56
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.43'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta44Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta44Pin.rollback.size, 'BETA44_CODE56_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 58) {
    requireThat(beta45Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 57
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.44'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta45Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta45Pin.rollback.size, 'BETA45_CODE57_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 59) {
    requireThat(beta46Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 58
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.45'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta46Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta46Pin.rollback.size, 'BETA46_CODE58_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 60) {
    requireThat(beta47Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 59
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.46'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta47Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta47Pin.rollback.size, 'BETA47_CODE59_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 61) {
    requireThat(beta48Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 60
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.47'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta48Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta48Pin.rollback.size, 'BETA48_CODE60_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 62) {
    requireThat(beta49Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 61
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.48'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta49Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta49Pin.rollback.size, 'BETA49_CODE61_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 63) {
    requireThat(beta50Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 62
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.49'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta50Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta50Pin.rollback.size, 'BETA50_CODE62_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 64) {
    requireThat(beta51Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 63
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.50'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta51Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta51Pin.rollback.size, 'BETA51_CODE63_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 65) {
    requireThat(beta52Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 64
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.51'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta52Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta52Pin.rollback.size, 'BETA52_CODE64_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 66) {
    requireThat(beta53Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 65
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.52'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta53Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta53Pin.rollback.size, 'BETA53_CODE65_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 67) {
    requireThat(beta54Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 66
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.53'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta54Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta54Pin.rollback.size, 'BETA54_CODE66_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 68) {
    requireThat(beta55Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 67
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.54'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta55Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta55Pin.rollback.size, 'BETA55_CODE67_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 69) {
    requireThat(beta56Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 68
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.55'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta56Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta56Pin.rollback.size, 'BETA56_CODE68_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 70) {
    requireThat(beta57Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 69
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.56'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta57Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta57Pin.rollback.size, 'BETA57_CODE69_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 71) {
    requireThat(beta58Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 70
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.57'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta58Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta58Pin.rollback.size, 'BETA58_CODE70_CAS_BASELINE_REQUIRED')
  }
  if (metadata.ANDROID_VERSION_CODE === 72) {
    requireThat(beta59Pin && expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 71
      && expectedCurrentMetadata.ANDROID_VERSION_NAME === '1.0.0-beta.58'
      && String(expectedCurrentMetadata.ANDROID_APK_SHA256).toUpperCase() === beta59Pin.rollback.sha256
      && expectedCurrentMetadata.ANDROID_APK_SIZE === beta59Pin.rollback.size, 'BETA59_CODE71_CAS_BASELINE_REQUIRED')
  }
  validateProductionRelease(appDir, expectedProductionSha)
  const root = path.resolve(appDir)
  const sharedDir = path.join(root, 'shared')
  const sharedStat = lstatSync(sharedDir)
  requireThat(sharedStat.isDirectory() && !sharedStat.isSymbolicLink(), 'UNSAFE_SHARED_DIRECTORY')
  const envPath = path.join(sharedDir, '.env')
  const envStat = lstatSync(envPath)
  requireThat(envStat.isFile() && !envStat.isSymbolicLink() && envStat.size > 0, 'UNSAFE_ENV_FILE')
  const original = readFileSync(envPath)
  if (metadata.ANDROID_VERSION_CODE === 34) {
    requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === CODE33_ROLLBACK_OBJECT_KEY, 'RC14_CODE33_ROLLBACK_SOURCE_MISMATCH')
  }
  if (metadata.ANDROID_VERSION_CODE === 35) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === CODE34_ROLLBACK_OBJECT_KEY, 'BETA22_CODE34_ROLLBACK_SOURCE_MISMATCH')
  if (metadata.ANDROID_VERSION_CODE === 36) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === CODE35_ROLLBACK_OBJECT_KEY, 'BETA23_CODE35_ROLLBACK_SOURCE_MISMATCH')
  if (metadata.ANDROID_VERSION_CODE === 37) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === CODE36_ROLLBACK_OBJECT_KEY, 'BETA24_CODE36_ROLLBACK_SOURCE_MISMATCH')
  if (metadata.ANDROID_VERSION_CODE === 57) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === beta44Pin.rollback.objectKey, 'BETA44_CODE56_ROLLBACK_SOURCE_MISMATCH')
  if (metadata.ANDROID_VERSION_CODE === 58) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === beta45Pin.rollback.objectKey, 'BETA45_CODE57_ROLLBACK_SOURCE_MISMATCH')
  if (metadata.ANDROID_VERSION_CODE === 59) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === beta46Pin.rollback.objectKey, 'BETA46_CODE58_ROLLBACK_SOURCE_MISMATCH')
  if (metadata.ANDROID_VERSION_CODE === 60) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === beta47Pin.rollback.objectKey, 'BETA47_CODE59_ROLLBACK_SOURCE_MISMATCH')
  if (metadata.ANDROID_VERSION_CODE === 61) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === beta48Pin.rollback.objectKey, 'BETA48_CODE60_ROLLBACK_SOURCE_MISMATCH')
  if (metadata.ANDROID_VERSION_CODE === 62) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === beta49Pin.rollback.objectKey, 'BETA49_CODE61_ROLLBACK_SOURCE_MISMATCH')
  if (metadata.ANDROID_VERSION_CODE === 63) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === beta50Pin.rollback.objectKey, 'BETA50_CODE62_ROLLBACK_SOURCE_MISMATCH')
  if (metadata.ANDROID_VERSION_CODE === 64) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === beta51Pin.rollback.objectKey, 'BETA51_CODE63_ROLLBACK_SOURCE_MISMATCH')
  if (metadata.ANDROID_VERSION_CODE === 65) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === beta52Pin.rollback.objectKey, 'BETA52_CODE64_ROLLBACK_SOURCE_MISMATCH')
  if (metadata.ANDROID_VERSION_CODE === 66) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === beta53Pin.rollback.objectKey, 'BETA53_CODE65_ROLLBACK_SOURCE_MISMATCH')
  if (metadata.ANDROID_VERSION_CODE === 67) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === beta54Pin.rollback.objectKey, 'BETA54_CODE66_ROLLBACK_SOURCE_MISMATCH')
  if (metadata.ANDROID_VERSION_CODE === 68) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === beta55Pin.rollback.objectKey, 'BETA55_CODE67_ROLLBACK_SOURCE_MISMATCH')
  if (metadata.ANDROID_VERSION_CODE === 69) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === beta56Pin.rollback.objectKey, 'BETA56_CODE68_ROLLBACK_SOURCE_MISMATCH')
  if (metadata.ANDROID_VERSION_CODE === 70) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === beta57Pin.rollback.objectKey, 'BETA57_CODE69_ROLLBACK_SOURCE_MISMATCH')
  if (metadata.ANDROID_VERSION_CODE === 71) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === beta58Pin.rollback.objectKey, 'BETA58_CODE70_ROLLBACK_SOURCE_MISMATCH')
  if (metadata.ANDROID_VERSION_CODE === 72) requireThat(dotenv.parse(original).ANDROID_APK_COS_KEY === beta59Pin.rollback.objectKey, 'BETA59_CODE71_ROLLBACK_SOURCE_MISMATCH')
  validateExpectedCurrentMetadata(original.toString('utf8'), expectedCurrentMetadata)
  const updated = replaceMetadataLines(original.toString('utf8'), metadata)
  const backupPath = createProtectedBackup(sharedDir, envPath, envStat, original, now)
  writeAtomically(envPath, updated, envStat)
  const written = readFileSync(envPath, 'utf8')
  requireThat(written === updated, 'ENV_UPDATE_VERIFICATION_FAILED')
  return { backupPath, changedKeys: [...METADATA_KEYS], envSha256: sha256(written) }
}

function parseEnvMetadata(source, code) {
  const parsed = dotenv.parse(source)
  const result = Object.fromEntries(METADATA_KEYS.map((key) => [key, parsed[key]]))
  requireThat(METADATA_KEYS.every((key) => typeof result[key] === 'string'), code)
  return result
}

function validateRollbackBaseline(metadata) {
  requireThat(metadata.ANDROID_VERSION_NAME === '1.0.0-beta.21', 'ROLLBACK_SOURCE_VERSION_NAME_MISMATCH')
  requireThat(metadata.ANDROID_VERSION_CODE === '30', 'ROLLBACK_SOURCE_VERSION_CODE_MISMATCH')
  requireThat(metadata.ANDROID_MINIMUM_VERSION_CODE === '19', 'ROLLBACK_SOURCE_MINIMUM_VERSION_MISMATCH')
  requireThat(metadata.ANDROID_FORCE_UPDATE === 'false', 'ROLLBACK_SOURCE_FORCE_UPDATE_MISMATCH')
  requireThat(metadata.ANDROID_APK_SHA256?.toUpperCase() === CODE30_APK_SHA256, 'ROLLBACK_SOURCE_APK_SHA256_MISMATCH')
  requireThat(metadata.ANDROID_APK_SIZE === String(CODE30_APK_SIZE), 'ROLLBACK_SOURCE_APK_SIZE_MISMATCH')
  requireThat(/^android\/releases\/ECFC-1\.0\.0-beta\.21-release-beta21-rc10-\d{8}-\d{6}\.apk$/.test(metadata.ANDROID_APK_COS_KEY || ''), 'ROLLBACK_SOURCE_OBJECT_KEY_MISMATCH')
  let notes
  try { notes = JSON.parse(metadata.ANDROID_RELEASE_NOTES) } catch { throw new Error('ROLLBACK_SOURCE_RELEASE_NOTES_INVALID') }
  requireThat(Array.isArray(notes) && notes.length === 6 && notes[5] === 'Beta.21 RC10 内测版本', 'ROLLBACK_SOURCE_RELEASE_NOTES_INVALID')
  requireThat(Number.isFinite(Date.parse(metadata.ANDROID_PUBLISHED_AT || '')), 'ROLLBACK_SOURCE_PUBLISHED_AT_INVALID')
}

function validateCurrentRc11(metadata) {
  requireThat(metadata.ANDROID_VERSION_NAME === '1.0.0-beta.21', 'ROLLBACK_CURRENT_VERSION_NAME_MISMATCH')
  requireThat(metadata.ANDROID_VERSION_CODE === '31', 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  requireThat(metadata.ANDROID_MINIMUM_VERSION_CODE === '19', 'ROLLBACK_CURRENT_MINIMUM_VERSION_MISMATCH')
  requireThat(metadata.ANDROID_FORCE_UPDATE === 'false', 'ROLLBACK_CURRENT_FORCE_UPDATE_MISMATCH')
  requireThat(metadata.ANDROID_APK_SHA256?.toUpperCase() === RC11_APK_SHA256, 'ROLLBACK_CURRENT_APK_SHA256_MISMATCH')
  requireThat(metadata.ANDROID_APK_SIZE === String(RC11_APK_SIZE), 'ROLLBACK_CURRENT_APK_SIZE_MISMATCH')
  requireThat(/^android\/releases\/ECFC-1\.0\.0-beta\.21-release-beta21-rc11-\d{8}-\d{6}-run\d+-attempt[1-9]\d*\.apk$/.test(metadata.ANDROID_APK_COS_KEY || ''), 'ROLLBACK_CURRENT_OBJECT_KEY_MISMATCH')
  let notes
  try { notes = JSON.parse(metadata.ANDROID_RELEASE_NOTES) } catch { throw new Error('ROLLBACK_CURRENT_RELEASE_NOTES_INVALID') }
  requireThat(Array.isArray(notes) && notes.length === 6 && notes[5] === 'Beta.21 RC11 内测版本', 'ROLLBACK_CURRENT_RELEASE_NOTES_INVALID')
  requireThat(Number.isFinite(Date.parse(metadata.ANDROID_PUBLISHED_AT || '')), 'ROLLBACK_CURRENT_PUBLISHED_AT_INVALID')
}

function validateCode31RollbackBaseline(metadata) {
  requireThat(metadata.ANDROID_VERSION_NAME === '1.0.0-beta.21', 'ROLLBACK_SOURCE_VERSION_NAME_MISMATCH')
  requireThat(metadata.ANDROID_VERSION_CODE === '31', 'ROLLBACK_SOURCE_VERSION_CODE_MISMATCH')
  requireThat(metadata.ANDROID_MINIMUM_VERSION_CODE === '19', 'ROLLBACK_SOURCE_MINIMUM_VERSION_MISMATCH')
  requireThat(metadata.ANDROID_FORCE_UPDATE === 'false', 'ROLLBACK_SOURCE_FORCE_UPDATE_MISMATCH')
  requireThat(metadata.ANDROID_APK_SHA256?.toUpperCase() === RC11_APK_SHA256, 'ROLLBACK_SOURCE_APK_SHA256_MISMATCH')
  requireThat(metadata.ANDROID_APK_SIZE === String(RC11_APK_SIZE), 'ROLLBACK_SOURCE_APK_SIZE_MISMATCH')
  requireThat(metadata.ANDROID_APK_COS_KEY === CODE31_ROLLBACK_OBJECT_KEY, 'ROLLBACK_SOURCE_OBJECT_KEY_MISMATCH')
  let notes
  try { notes = JSON.parse(metadata.ANDROID_RELEASE_NOTES) } catch { throw new Error('ROLLBACK_SOURCE_RELEASE_NOTES_INVALID') }
  requireThat(Array.isArray(notes) && notes.length === 6 && notes[5] === 'Beta.21 RC11 内测版本', 'ROLLBACK_SOURCE_RELEASE_NOTES_INVALID')
  requireThat(Number.isFinite(Date.parse(metadata.ANDROID_PUBLISHED_AT || '')), 'ROLLBACK_SOURCE_PUBLISHED_AT_INVALID')
}

function validateCurrentRc12(metadata) {
  requireThat(metadata.ANDROID_VERSION_NAME === '1.0.0-beta.21', 'ROLLBACK_CURRENT_VERSION_NAME_MISMATCH')
  requireThat(metadata.ANDROID_VERSION_CODE === '32', 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  requireThat(metadata.ANDROID_MINIMUM_VERSION_CODE === '19', 'ROLLBACK_CURRENT_MINIMUM_VERSION_MISMATCH')
  requireThat(metadata.ANDROID_FORCE_UPDATE === 'false', 'ROLLBACK_CURRENT_FORCE_UPDATE_MISMATCH')
  requireThat(metadata.ANDROID_APK_SHA256?.toUpperCase() === RC12_APK_SHA256, 'ROLLBACK_CURRENT_APK_SHA256_MISMATCH')
  requireThat(metadata.ANDROID_APK_SIZE === String(RC12_APK_SIZE), 'ROLLBACK_CURRENT_APK_SIZE_MISMATCH')
  requireThat(/^android\/releases\/ECFC-1\.0\.0-beta\.21-release-beta21-rc12-\d{8}-\d{6}-run\d+-attempt[1-9]\d*\.apk$/.test(metadata.ANDROID_APK_COS_KEY || ''), 'ROLLBACK_CURRENT_OBJECT_KEY_MISMATCH')
  let notes
  try { notes = JSON.parse(metadata.ANDROID_RELEASE_NOTES) } catch { throw new Error('ROLLBACK_CURRENT_RELEASE_NOTES_INVALID') }
  requireThat(Array.isArray(notes) && notes.length === 6 && notes[5] === 'Beta.21 RC12 内测版本', 'ROLLBACK_CURRENT_RELEASE_NOTES_INVALID')
  requireThat(Number.isFinite(Date.parse(metadata.ANDROID_PUBLISHED_AT || '')), 'ROLLBACK_CURRENT_PUBLISHED_AT_INVALID')
}

function validateCode33RollbackBaseline(metadata) {
  requireThat(metadata.ANDROID_VERSION_NAME === '1.0.0-beta.21', 'ROLLBACK_SOURCE_VERSION_NAME_MISMATCH')
  requireThat(metadata.ANDROID_VERSION_CODE === '33', 'ROLLBACK_SOURCE_VERSION_CODE_MISMATCH')
  requireThat(metadata.ANDROID_MINIMUM_VERSION_CODE === '19', 'ROLLBACK_SOURCE_MINIMUM_VERSION_MISMATCH')
  requireThat(metadata.ANDROID_FORCE_UPDATE === 'false', 'ROLLBACK_SOURCE_FORCE_UPDATE_MISMATCH')
  requireThat(metadata.ANDROID_APK_SHA256?.toUpperCase() === RC13_APK_SHA256, 'ROLLBACK_SOURCE_APK_SHA256_MISMATCH')
  requireThat(metadata.ANDROID_APK_SIZE === String(RC13_APK_SIZE), 'ROLLBACK_SOURCE_APK_SIZE_MISMATCH')
  requireThat(metadata.ANDROID_APK_COS_KEY === CODE33_ROLLBACK_OBJECT_KEY, 'ROLLBACK_SOURCE_OBJECT_KEY_MISMATCH')
  let notes
  try { notes = JSON.parse(metadata.ANDROID_RELEASE_NOTES) } catch { throw new Error('ROLLBACK_SOURCE_RELEASE_NOTES_INVALID') }
  const expectedNotes = [
    '基于 RC11 候选源码恢复 Beta21 原有移动端功能',
    '恢复广场、好友动态、活动及处方相关入口与交互',
    '恢复 EasMUSIC、「还有什么可以送给你」及勋章展览馆体验',
    '改进被访问用户主页背景显示与勋章展览馆交互',
    '保留 Native Bearer、多账号隔离及反馈上传认证修复',
    'Beta.21 RC13 内测版本',
  ]
  requireThat(JSON.stringify(notes) === JSON.stringify(expectedNotes), 'ROLLBACK_SOURCE_RELEASE_NOTES_INVALID')
  requireThat(Date.parse(metadata.ANDROID_PUBLISHED_AT || '') === Date.parse('2026-11-04T20:42:23.000Z'), 'ROLLBACK_SOURCE_PUBLISHED_AT_INVALID')
}

function validateCode34RollbackBaseline(metadata) {
  requireThat(metadata.ANDROID_VERSION_NAME === '1.0.0-beta.21', 'ROLLBACK_SOURCE_VERSION_NAME_MISMATCH')
  requireThat(metadata.ANDROID_VERSION_CODE === '34', 'ROLLBACK_SOURCE_VERSION_CODE_MISMATCH')
  requireThat(metadata.ANDROID_MINIMUM_VERSION_CODE === '19', 'ROLLBACK_SOURCE_MINIMUM_VERSION_MISMATCH')
  requireThat(metadata.ANDROID_FORCE_UPDATE === 'false', 'ROLLBACK_SOURCE_FORCE_UPDATE_MISMATCH')
  requireThat(metadata.ANDROID_APK_SHA256?.toUpperCase() === RC14_APK_SHA256, 'ROLLBACK_SOURCE_APK_SHA256_MISMATCH')
  requireThat(metadata.ANDROID_APK_SIZE === String(RC14_APK_SIZE), 'ROLLBACK_SOURCE_APK_SIZE_MISMATCH')
  requireThat(metadata.ANDROID_APK_COS_KEY === CODE34_ROLLBACK_OBJECT_KEY, 'ROLLBACK_SOURCE_OBJECT_KEY_MISMATCH')
  let notes
  try { notes = JSON.parse(metadata.ANDROID_RELEASE_NOTES) } catch { throw new Error('ROLLBACK_SOURCE_RELEASE_NOTES_INVALID') }
  const expectedNotes = ["支持查看与取消本人定时发布的帖子","完善活动中心报名体验","完善话题参与和开奖结果体验","改进通知跳转和列表刷新","改进多账号状态处理","Beta.21 RC14 内测版本"]
  requireThat(JSON.stringify(notes) === JSON.stringify(expectedNotes), 'ROLLBACK_SOURCE_RELEASE_NOTES_INVALID')
  requireThat(Date.parse(metadata.ANDROID_PUBLISHED_AT || '') === Date.parse('2026-11-13T13:18:23.000Z'), 'ROLLBACK_SOURCE_PUBLISHED_AT_INVALID')
}

function validateCode35RollbackBaseline(metadata) {
  requireThat(metadata.ANDROID_VERSION_NAME === '1.0.0-beta.22', 'ROLLBACK_SOURCE_VERSION_NAME_MISMATCH')
  requireThat(metadata.ANDROID_VERSION_CODE === '35', 'ROLLBACK_SOURCE_VERSION_CODE_MISMATCH')
  requireThat(metadata.ANDROID_MINIMUM_VERSION_CODE === '19', 'ROLLBACK_SOURCE_MINIMUM_VERSION_MISMATCH')
  requireThat(metadata.ANDROID_FORCE_UPDATE === 'false', 'ROLLBACK_SOURCE_FORCE_UPDATE_MISMATCH')
  requireThat(metadata.ANDROID_APK_SHA256?.toUpperCase() === BETA22_APK_SHA256, 'ROLLBACK_SOURCE_APK_SHA256_MISMATCH')
  requireThat(metadata.ANDROID_APK_SIZE === String(BETA22_APK_SIZE), 'ROLLBACK_SOURCE_APK_SIZE_MISMATCH')
  requireThat(metadata.ANDROID_APK_COS_KEY === CODE35_ROLLBACK_OBJECT_KEY, 'ROLLBACK_SOURCE_OBJECT_KEY_MISMATCH')
  let notes
  try { notes = JSON.parse(metadata.ANDROID_RELEASE_NOTES) } catch { throw new Error('ROLLBACK_SOURCE_RELEASE_NOTES_INVALID') }
  const expectedNotes = [
    '统一个人主页和活动中心扫码核销入口',
    '展示当前活动真实物料与领取状态',
    '展示全部中奖奖品及领取状态',
    '核销前使用应用内明细确认弹窗',
    '完善核销权限、幂等与并发保护',
    'Beta.22 正式版本',
  ]
  requireThat(JSON.stringify(notes) === JSON.stringify(expectedNotes), 'ROLLBACK_SOURCE_RELEASE_NOTES_INVALID')
  requireThat(Date.parse(metadata.ANDROID_PUBLISHED_AT || '') === Date.parse('2026-11-13T23:18:16.000Z'), 'ROLLBACK_SOURCE_PUBLISHED_AT_INVALID')
}

function validateCode36RollbackBaseline(metadata) {
  requireThat(metadata.ANDROID_VERSION_NAME === '1.0.0-beta.23', 'ROLLBACK_SOURCE_VERSION_NAME_MISMATCH')
  requireThat(metadata.ANDROID_VERSION_CODE === '36', 'ROLLBACK_SOURCE_VERSION_CODE_MISMATCH')
  requireThat(metadata.ANDROID_MINIMUM_VERSION_CODE === '19', 'ROLLBACK_SOURCE_MINIMUM_VERSION_MISMATCH')
  requireThat(metadata.ANDROID_FORCE_UPDATE === 'false', 'ROLLBACK_SOURCE_FORCE_UPDATE_MISMATCH')
  requireThat(metadata.ANDROID_APK_SHA256?.toUpperCase() === BETA23_APK_SHA256, 'ROLLBACK_SOURCE_APK_SHA256_MISMATCH')
  requireThat(metadata.ANDROID_APK_SIZE === String(BETA23_APK_SIZE), 'ROLLBACK_SOURCE_APK_SIZE_MISMATCH')
  requireThat(metadata.ANDROID_APK_COS_KEY === CODE36_ROLLBACK_OBJECT_KEY, 'ROLLBACK_SOURCE_OBJECT_KEY_MISMATCH')
  let notes
  try { notes = JSON.parse(metadata.ANDROID_RELEASE_NOTES) } catch { throw new Error('ROLLBACK_SOURCE_RELEASE_NOTES_INVALID') }
  const expectedNotes = [
    '支持 EasMUSIC 在线修复播放问题',
    '支持 EasMUSIC 本地导入音乐',
    '完善后台播放与锁屏通知',
    '划掉应用后停止播放',
    '补充隐私时长统计',
    'Beta.23 正式版本',
  ]
  requireThat(JSON.stringify(notes) === JSON.stringify(expectedNotes), 'ROLLBACK_SOURCE_RELEASE_NOTES_INVALID')
  requireThat(Date.parse(metadata.ANDROID_PUBLISHED_AT || '') === Date.parse('2026-11-17T17:30:43.000Z'), 'ROLLBACK_SOURCE_PUBLISHED_AT_INVALID')
}

export function restoreAndroidVersionEnv({ appDir, expectedProductionSha, backupName, targetVersionCode, code30BackupObjectKey, expectedCurrentMetadata, expectedCurrentObjectKey, rc13Pin, rc14Pin, beta22Pin, beta23Pin, beta24Pin, beta39Pin, beta40Pin, beta41Pin, beta43Pin, beta44Pin, beta45Pin, beta46Pin, beta47Pin, beta48Pin, beta49Pin, beta50Pin, beta51Pin, beta52Pin, beta53Pin, beta54Pin, beta55Pin, beta56Pin, beta57Pin, beta58Pin, beta59Pin, now = new Date() }) {
  const rollbackVersionCode = targetVersionCode
  requireThat(rollbackVersionCode === 30 || rollbackVersionCode === 31 || rollbackVersionCode === 32 || rollbackVersionCode === 33 || rollbackVersionCode === 34 || rollbackVersionCode === 35 || rollbackVersionCode === 36 || rollbackVersionCode === 52 || rollbackVersionCode === 53 || rollbackVersionCode === 54 || rollbackVersionCode === 56 || rollbackVersionCode === 57 || rollbackVersionCode === 58 || rollbackVersionCode === 59 || rollbackVersionCode === 60 || rollbackVersionCode === 61 || rollbackVersionCode === 62 || rollbackVersionCode === 63 || rollbackVersionCode === 64 || rollbackVersionCode === 65 || rollbackVersionCode === 66 || rollbackVersionCode === 67 || rollbackVersionCode === 68 || rollbackVersionCode === 69 || rollbackVersionCode === 70 || rollbackVersionCode === 71, 'INVALID_ROLLBACK_TARGET')
  requireThat(rollbackVersionCode === 30
    ? typeof code30BackupObjectKey === 'string'
    : !code30BackupObjectKey, 'INVALID_ROLLBACK_TARGET')
  validateProductionRelease(appDir, expectedProductionSha)
  requireThat(typeof backupName === 'string'
    && /^android-release-[A-Za-z0-9T.-]+-[0-9a-f-]{36}\.env$/.test(backupName)
    && path.basename(backupName) === backupName, 'INVALID_ROLLBACK_BACKUP_NAME')
  if (rollbackVersionCode === 30) {
    requireThat(typeof code30BackupObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.21-code30-backup-\d{8}-\d{6}-run\d+-attempt[1-9]\d*\.apk$/.test(code30BackupObjectKey), 'INVALID_CODE30_BACKUP_OBJECT_KEY')
  } else {
    requireThat(!code30BackupObjectKey, 'INVALID_CODE30_OBJECT_FOR_CODE31_ROLLBACK')
  }

  const root = path.resolve(appDir)
  const sharedDir = path.join(root, 'shared')
  const sharedStat = lstatSync(sharedDir)
  requireThat(sharedStat.isDirectory() && !sharedStat.isSymbolicLink(), 'UNSAFE_SHARED_DIRECTORY')
  const envPath = path.join(sharedDir, '.env')
  const envStat = lstatSync(envPath)
  requireThat(envStat.isFile() && !envStat.isSymbolicLink() && envStat.size > 0, 'UNSAFE_ENV_FILE')
  const currentContents = readFileSync(envPath)
  const currentMetadata = parseEnvMetadata(currentContents.toString('utf8'), 'ROLLBACK_CURRENT_METADATA_MISSING')
  if (rollbackVersionCode === 53) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 54, 'BETA41_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.41-internal-code54-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA41_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(20).fill(undefined), beta41Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 54, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 54) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 56, 'BETA43_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.43-internal-code56-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA43_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(21).fill(undefined), beta43Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 56, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 56) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 57, 'BETA44_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.44-internal-code57-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA44_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(22).fill(undefined), beta44Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 57, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 57) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 58, 'BETA45_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.45-internal-code58-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA45_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(23).fill(undefined), beta45Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 58, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 58) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 59, 'BETA46_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.46-internal-code59-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA46_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(24).fill(undefined), beta46Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 59, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 59) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 60, 'BETA47_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.47-internal-code60-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA47_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(25).fill(undefined), beta47Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 60, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 60) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 61, 'BETA48_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.48-internal-code61-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA48_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(26).fill(undefined), beta48Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 61, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 61) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 62, 'BETA49_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.49-internal-code62-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA49_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(27).fill(undefined), beta49Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 62, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 62) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 63, 'BETA50_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.50-internal-code63-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA50_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(28).fill(undefined), beta50Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 63, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 63) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 64, 'BETA51_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.51-internal-code64-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA51_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(29).fill(undefined), beta51Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 64, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 64) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 65, 'BETA52_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.52-internal-code65-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA52_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(30).fill(undefined), beta52Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 65, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 65) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 66, 'BETA53_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.53-internal-code66-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA53_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(31).fill(undefined), beta53Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 66, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 66) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 67, 'BETA54_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.54-internal-code67-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA54_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(32).fill(undefined), beta54Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 67, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 67) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 68, 'BETA55_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.55-internal-code68-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA55_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(33).fill(undefined), beta55Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 68, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 68) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 69, 'BETA56_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.56-internal-code69-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA56_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(34).fill(undefined), beta56Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 69, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 69) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 70, 'BETA57_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.57-internal-code70-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA57_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(35).fill(undefined), beta57Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 70, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 70) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 71, 'BETA58_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.58-internal-code71-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA58_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(36).fill(undefined), beta58Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 71, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 71) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 72, 'BETA59_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.59-internal-code72-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA59_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(37).fill(undefined), beta59Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 72, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 52) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 53, 'BETA40_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.40-internal-code53-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA40_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = { ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, ...Array(19).fill(undefined), beta40Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 53, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 36) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 37, 'BETA24_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.24-internal-code37-[0-9a-f]{40}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA24_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = {
      ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, undefined, undefined, undefined, undefined, beta24Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 37, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')

  } else if (rollbackVersionCode === 35) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 36, 'BETA23_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.23-release-beta23-\d{8}-\d{6}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA23_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = {
      ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, undefined, undefined, undefined, beta23Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 36, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')

  } else if (rollbackVersionCode === 34) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 35, 'BETA22_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.22-release-beta22-\d{8}-\d{6}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'BETA22_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = {
      ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, undefined, undefined, beta22Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 35, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')

  } else if (rollbackVersionCode === 33) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 34, 'RC14_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.21-release-beta21-rc14-\d{8}-\d{6}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'RC14_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = {
      ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, undefined, rc14Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 34, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 32) {
    requireThat(expectedCurrentMetadata && expectedCurrentMetadata.ANDROID_VERSION_CODE === 33, 'RC13_ROLLBACK_CAS_BASELINE_REQUIRED')
    requireThat(typeof expectedCurrentObjectKey === 'string'
      && /^android\/releases\/ECFC-1\.0\.0-beta\.21-release-beta21-rc13-\d{8}-\d{6}-run\d+-attempt[1-9]\d*\.apk$/.test(expectedCurrentObjectKey), 'RC13_ROLLBACK_OBJECT_KEY_INVALID')
    validateExpectedCurrentMetadata(currentContents.toString('utf8'), expectedCurrentMetadata)
    requireThat(currentMetadata.ANDROID_APK_COS_KEY === expectedCurrentObjectKey, 'ANDROID_BASELINE_MISMATCH:ANDROID_APK_COS_KEY')
    const candidate = {
      ...currentMetadata,
      ANDROID_VERSION_CODE: Number(currentMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(currentMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: currentMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : currentMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : null,
      ANDROID_APK_SIZE: Number(currentMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(candidate, rc13Pin)
    requireThat(candidate.ANDROID_VERSION_CODE === 33, 'ROLLBACK_CURRENT_VERSION_CODE_MISMATCH')
  } else if (rollbackVersionCode === 31) validateCurrentRc12(currentMetadata)
  else validateCurrentRc11(currentMetadata)

  const backupDir = path.join(sharedDir, '.env-backups')
  const backupDirStat = lstatSync(backupDir)
  requireThat(backupDirStat.isDirectory() && !backupDirStat.isSymbolicLink(), 'UNSAFE_BACKUP_DIRECTORY')
  const backupPath = path.join(backupDir, backupName)
  const backupStat = lstatSync(backupPath)
  requireThat(backupStat.isFile() && !backupStat.isSymbolicLink(), 'UNSAFE_ROLLBACK_BACKUP_FILE')
  requireThat(realpathSync(backupPath).startsWith(realpathSync(backupDir) + path.sep), 'ROLLBACK_BACKUP_OUTSIDE_DIRECTORY')
  if (process.platform !== 'win32') {
    requireThat((backupStat.mode & 0o777) === 0o600, 'UNPROTECTED_ROLLBACK_BACKUP')
    requireThat(backupStat.uid === envStat.uid, 'ROLLBACK_BACKUP_OWNER_MISMATCH')
  }
  const originalMetadata = parseEnvMetadata(readFileSync(backupPath).toString('utf8'), 'ROLLBACK_SOURCE_METADATA_MISSING')
  if (rollbackVersionCode === 53) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(19).fill(undefined), beta40Pin)
    requireThat(original.ANDROID_VERSION_CODE === 53 && original.ANDROID_APK_COS_KEY === beta41Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta41Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta41Pin.rollback.size,
    'BETA41_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 54) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(20).fill(undefined), beta41Pin)
    requireThat(original.ANDROID_VERSION_CODE === 54 && original.ANDROID_APK_COS_KEY === beta43Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta43Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta43Pin.rollback.size,
    'BETA43_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 56) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(21).fill(undefined), beta43Pin)
    requireThat(original.ANDROID_VERSION_CODE === 56 && original.ANDROID_APK_COS_KEY === beta44Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta44Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta44Pin.rollback.size,
    'BETA44_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 57) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(22).fill(undefined), beta44Pin)
    requireThat(original.ANDROID_VERSION_CODE === 57 && original.ANDROID_APK_COS_KEY === beta45Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta45Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta45Pin.rollback.size,
    'BETA45_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 58) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(23).fill(undefined), beta45Pin)
    requireThat(original.ANDROID_VERSION_CODE === 58 && original.ANDROID_APK_COS_KEY === beta46Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta46Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta46Pin.rollback.size,
    'BETA46_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 59) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(24).fill(undefined), beta46Pin)
    requireThat(original.ANDROID_VERSION_CODE === 59 && original.ANDROID_APK_COS_KEY === beta47Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta47Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta47Pin.rollback.size,
    'BETA47_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 60) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(25).fill(undefined), beta47Pin)
    requireThat(original.ANDROID_VERSION_CODE === 60 && original.ANDROID_APK_COS_KEY === beta48Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta48Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta48Pin.rollback.size,
    'BETA48_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 61) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(26).fill(undefined), beta48Pin)
    requireThat(original.ANDROID_VERSION_CODE === 61 && original.ANDROID_APK_COS_KEY === beta49Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta49Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta49Pin.rollback.size,
    'BETA49_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 62) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(27).fill(undefined), beta49Pin)
    requireThat(original.ANDROID_VERSION_CODE === 62 && original.ANDROID_APK_COS_KEY === beta50Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta50Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta50Pin.rollback.size,
    'BETA50_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 63) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(28).fill(undefined), beta50Pin)
    requireThat(original.ANDROID_VERSION_CODE === 63 && original.ANDROID_APK_COS_KEY === beta51Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta51Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta51Pin.rollback.size,
    'BETA51_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 64) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(29).fill(undefined), beta51Pin)
    requireThat(original.ANDROID_VERSION_CODE === 64 && original.ANDROID_APK_COS_KEY === beta52Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta52Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta52Pin.rollback.size,
    'BETA52_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 65) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(30).fill(undefined), beta52Pin)
    requireThat(original.ANDROID_VERSION_CODE === 65 && original.ANDROID_APK_COS_KEY === beta53Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta53Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta53Pin.rollback.size,
    'BETA53_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 66) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(31).fill(undefined), beta53Pin)
    requireThat(original.ANDROID_VERSION_CODE === 66 && original.ANDROID_APK_COS_KEY === beta54Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta54Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta54Pin.rollback.size,
    'BETA54_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 67) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(32).fill(undefined), beta54Pin)
    requireThat(original.ANDROID_VERSION_CODE === 67 && original.ANDROID_APK_COS_KEY === beta55Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta55Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta55Pin.rollback.size,
    'BETA55_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 68) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(33).fill(undefined), beta55Pin)
    requireThat(original.ANDROID_VERSION_CODE === 68 && original.ANDROID_APK_COS_KEY === beta56Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta56Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta56Pin.rollback.size,
    'BETA56_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 69) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(34).fill(undefined), beta56Pin)
    requireThat(original.ANDROID_VERSION_CODE === 69 && original.ANDROID_APK_COS_KEY === beta57Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta57Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta57Pin.rollback.size,
    'BETA57_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 70) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(35).fill(undefined), beta57Pin)
    requireThat(original.ANDROID_VERSION_CODE === 70 && original.ANDROID_APK_COS_KEY === beta58Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta58Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta58Pin.rollback.size,
    'BETA58_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 71) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(36).fill(undefined), beta58Pin)
    requireThat(original.ANDROID_VERSION_CODE === 71 && original.ANDROID_APK_COS_KEY === beta59Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta59Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta59Pin.rollback.size,
    'BETA59_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 52) {
    const original = { ...originalMetadata,
      ANDROID_VERSION_CODE: Number(originalMetadata.ANDROID_VERSION_CODE),
      ANDROID_MINIMUM_VERSION_CODE: Number(originalMetadata.ANDROID_MINIMUM_VERSION_CODE),
      ANDROID_FORCE_UPDATE: originalMetadata.ANDROID_FORCE_UPDATE === 'false' ? false : originalMetadata.ANDROID_FORCE_UPDATE === 'true' ? true : null,
      ANDROID_APK_SIZE: Number(originalMetadata.ANDROID_APK_SIZE),
    }
    validateMetadata(original, ...Array(18).fill(undefined), beta39Pin)
    requireThat(original.ANDROID_VERSION_CODE === 52 && original.ANDROID_APK_COS_KEY === beta40Pin.rollback.objectKey
      && original.ANDROID_APK_SHA256 === beta40Pin.rollback.sha256 && original.ANDROID_APK_SIZE === beta40Pin.rollback.size,
    'BETA40_ROLLBACK_SOURCE_MISMATCH')
  } else if (rollbackVersionCode === 36) validateCode36RollbackBaseline(originalMetadata)
  else if (rollbackVersionCode === 35) validateCode35RollbackBaseline(originalMetadata)
  else if (rollbackVersionCode === 34) validateCode34RollbackBaseline(originalMetadata)
  else if (rollbackVersionCode === 33) validateCode33RollbackBaseline(originalMetadata)
  else if (rollbackVersionCode === 32) {
    validateCurrentRc12(originalMetadata)
    requireThat(originalMetadata.ANDROID_APK_COS_KEY === CODE32_ROLLBACK_OBJECT_KEY, 'ROLLBACK_SOURCE_OBJECT_KEY_MISMATCH')
  } else if (rollbackVersionCode === 31) validateCode31RollbackBaseline(originalMetadata)
  else validateRollbackBaseline(originalMetadata)

  const restoredMetadata = Object.fromEntries(METADATA_KEYS.map((key) => [key, originalMetadata[key]]))
  restoredMetadata.ANDROID_VERSION_NAME = rollbackVersionCode === 58 ? '1.0.0-beta.45' : rollbackVersionCode === 60 ? '1.0.0-beta.47' : rollbackVersionCode === 61 ? '1.0.0-beta.48' : rollbackVersionCode === 62 ? '1.0.0-beta.49' : rollbackVersionCode === 63 ? '1.0.0-beta.50' : rollbackVersionCode === 64 ? '1.0.0-beta.51' : rollbackVersionCode === 65 ? '1.0.0-beta.52' : rollbackVersionCode === 66 ? '1.0.0-beta.53' : rollbackVersionCode === 67 ? '1.0.0-beta.54' : rollbackVersionCode === 68 ? '1.0.0-beta.55' : rollbackVersionCode === 69 ? '1.0.0-beta.56' : rollbackVersionCode === 70 ? '1.0.0-beta.57' : rollbackVersionCode === 71 ? '1.0.0-beta.58' : rollbackVersionCode === 59 ? '1.0.0-beta.46' : rollbackVersionCode === 57 ? '1.0.0-beta.44' : rollbackVersionCode === 56 ? '1.0.0-beta.43' : rollbackVersionCode === 54 ? '1.0.0-beta.41' : rollbackVersionCode === 53 ? '1.0.0-beta.40' : rollbackVersionCode === 52 ? '1.0.0-beta.39' : rollbackVersionCode === 36 ? '1.0.0-beta.23' : rollbackVersionCode === 35 ? '1.0.0-beta.22' : '1.0.0-beta.21'
  restoredMetadata.ANDROID_VERSION_CODE = rollbackVersionCode
  restoredMetadata.ANDROID_MINIMUM_VERSION_CODE = 19
  restoredMetadata.ANDROID_FORCE_UPDATE = false
  restoredMetadata.ANDROID_APK_COS_KEY = rollbackVersionCode === 30 ? code30BackupObjectKey : originalMetadata.ANDROID_APK_COS_KEY
  restoredMetadata.ANDROID_APK_SHA256 = (rollbackVersionCode === 52 || rollbackVersionCode === 53 || rollbackVersionCode === 54 || rollbackVersionCode === 56 || rollbackVersionCode === 57 || rollbackVersionCode === 58 || rollbackVersionCode === 59 || rollbackVersionCode === 60 || rollbackVersionCode === 61 || rollbackVersionCode === 62 || rollbackVersionCode === 63 || rollbackVersionCode === 64 || rollbackVersionCode === 65 || rollbackVersionCode === 66 || rollbackVersionCode === 67 || rollbackVersionCode === 68 || rollbackVersionCode === 69 || rollbackVersionCode === 70 || rollbackVersionCode === 71) ? originalMetadata.ANDROID_APK_SHA256 : rollbackVersionCode === 36 ? BETA23_APK_SHA256 : rollbackVersionCode === 35 ? BETA22_APK_SHA256 : rollbackVersionCode === 34 ? RC14_APK_SHA256 : rollbackVersionCode === 33 ? RC13_APK_SHA256 : rollbackVersionCode === 32 ? RC12_APK_SHA256 : rollbackVersionCode === 31 ? RC11_APK_SHA256 : CODE30_APK_SHA256
  restoredMetadata.ANDROID_APK_SIZE = (rollbackVersionCode === 52 || rollbackVersionCode === 53 || rollbackVersionCode === 54 || rollbackVersionCode === 56 || rollbackVersionCode === 57 || rollbackVersionCode === 58 || rollbackVersionCode === 59 || rollbackVersionCode === 60 || rollbackVersionCode === 61 || rollbackVersionCode === 62 || rollbackVersionCode === 63 || rollbackVersionCode === 64 || rollbackVersionCode === 65 || rollbackVersionCode === 66 || rollbackVersionCode === 67 || rollbackVersionCode === 68 || rollbackVersionCode === 69 || rollbackVersionCode === 70 || rollbackVersionCode === 71) ? Number(originalMetadata.ANDROID_APK_SIZE) : rollbackVersionCode === 36 ? BETA23_APK_SIZE : rollbackVersionCode === 35 ? BETA22_APK_SIZE : rollbackVersionCode === 34 ? RC14_APK_SIZE : rollbackVersionCode === 33 ? RC13_APK_SIZE : rollbackVersionCode === 32 ? RC12_APK_SIZE : rollbackVersionCode === 31 ? RC11_APK_SIZE : CODE30_APK_SIZE
  restoredMetadata.ANDROID_RELEASE_NOTES = originalMetadata.ANDROID_RELEASE_NOTES
  restoredMetadata.ANDROID_PUBLISHED_AT = originalMetadata.ANDROID_PUBLISHED_AT

  const updated = replaceMetadataLines(currentContents.toString('utf8'), restoredMetadata)
  const rollbackBackupPath = createProtectedBackup(sharedDir, envPath, envStat, currentContents, now)
  writeAtomically(envPath, updated, envStat)
  const written = readFileSync(envPath, 'utf8')
  requireThat(written === updated, 'ROLLBACK_ENV_UPDATE_VERIFICATION_FAILED')
  const writtenMetadata = parseEnvMetadata(written, 'ROLLBACK_RESULT_METADATA_MISSING')
  requireThat(writtenMetadata.ANDROID_VERSION_CODE === String(rollbackVersionCode)
    && writtenMetadata.ANDROID_VERSION_NAME === restoredMetadata.ANDROID_VERSION_NAME
    && writtenMetadata.ANDROID_MINIMUM_VERSION_CODE === '19' && writtenMetadata.ANDROID_FORCE_UPDATE === 'false'
    && writtenMetadata.ANDROID_APK_COS_KEY === restoredMetadata.ANDROID_APK_COS_KEY
    && writtenMetadata.ANDROID_APK_SHA256 === restoredMetadata.ANDROID_APK_SHA256
    && writtenMetadata.ANDROID_APK_SIZE === String(restoredMetadata.ANDROID_APK_SIZE)
    && writtenMetadata.ANDROID_RELEASE_NOTES === originalMetadata.ANDROID_RELEASE_NOTES
    && writtenMetadata.ANDROID_PUBLISHED_AT === originalMetadata.ANDROID_PUBLISHED_AT, 'ROLLBACK_RESULT_MISMATCH')
  return { backupPath: rollbackBackupPath, changedKeys: [...METADATA_KEYS], envSha256: sha256(written) }
}

function main() {
  requireThat(process.env.APP_DIR === PRODUCTION_APP_DIR, 'UNEXPECTED_PRODUCTION_APP_DIR')
  const expectedProductionSha = process.env.EXPECTED_PRODUCTION_SHA ?? ''
  const operation = process.env.ANDROID_RELEASE_OPERATION ?? 'publish'
  if (operation === 'rollback-code53') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 53,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta40Pin: rollback.beta40Pin, beta41Pin: rollback.beta41Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE54_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE53_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code54') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 54,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta41Pin: rollback.beta41Pin, beta43Pin: rollback.beta43Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE56_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE54_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code56') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 56,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta43Pin: rollback.beta43Pin, beta44Pin: rollback.beta44Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE57_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE56_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code57') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 57,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta44Pin: rollback.beta44Pin, beta45Pin: rollback.beta45Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE58_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE57_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code58') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 58,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta45Pin: rollback.beta45Pin, beta46Pin: rollback.beta46Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE59_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE58_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code59') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 59,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta46Pin: rollback.beta46Pin, beta47Pin: rollback.beta47Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE60_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE59_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code60') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 60,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta47Pin: rollback.beta47Pin, beta48Pin: rollback.beta48Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE61_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE60_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code61') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 61,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta48Pin: rollback.beta48Pin, beta49Pin: rollback.beta49Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE62_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE61_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code62') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 62,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta49Pin: rollback.beta49Pin, beta50Pin: rollback.beta50Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE63_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE62_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code63') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 63,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta50Pin: rollback.beta50Pin, beta51Pin: rollback.beta51Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE64_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE63_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code64') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 64,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta51Pin: rollback.beta51Pin, beta52Pin: rollback.beta52Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE65_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE64_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code65') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 65,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta52Pin: rollback.beta52Pin, beta53Pin: rollback.beta53Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE66_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE65_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code66') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 66,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta53Pin: rollback.beta53Pin, beta54Pin: rollback.beta54Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE67_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE66_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code67') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 67,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta54Pin: rollback.beta54Pin, beta55Pin: rollback.beta55Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE68_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE67_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code68') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 68,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta55Pin: rollback.beta55Pin, beta56Pin: rollback.beta56Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE69_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE68_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code69') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 69,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta56Pin: rollback.beta56Pin, beta57Pin: rollback.beta57Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE70_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE69_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code70') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 70,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta57Pin: rollback.beta57Pin, beta58Pin: rollback.beta58Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE71_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE70_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code71') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 71,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta58Pin: rollback.beta58Pin, beta59Pin: rollback.beta59Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE72_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE71_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code52') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 52,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey,
      beta39Pin: rollback.beta39Pin, beta40Pin: rollback.beta40Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE53_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE52_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code36') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 36,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey, beta24Pin: rollback.beta24Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE37_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE36_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code35') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 35,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey, beta23Pin: rollback.beta23Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE36_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE35_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code34') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 34,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey, beta22Pin: rollback.beta22Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE35_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE34_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code33') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 33,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey, rc14Pin: rollback.rc14Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE34_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE33_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code32') {
    const encoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({ appDir: PRODUCTION_APP_DIR, expectedProductionSha,
      backupName: rollback.backupName, targetVersionCode: 32,
      expectedCurrentMetadata: rollback.expectedCurrentMetadata, expectedCurrentObjectKey: rollback.expectedCurrentObjectKey, rc13Pin: rollback.rc13Pin })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE33_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE32_ATOMIC=YES')
    return
  }
  if (operation === 'rollback-code31') {
    const rollbackEncoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(rollbackEncoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(rollbackEncoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({
      appDir: PRODUCTION_APP_DIR,
      expectedProductionSha,
      backupName: rollback.backupName,
      targetVersionCode: 31,
    })
    console.log('PRODUCTION_SHA_VERIFIED=' + expectedProductionSha)
    console.log('ANDROID_METADATA_KEYS_RESTORED=' + result.changedKeys.length)
    console.log('CODE32_ENV_BACKUP_CREATED=' + path.basename(result.backupPath))
    console.log('ANDROID_METADATA_ROLLBACK_TO_CODE31_ATOMIC=YES')
    return
  }
  if (operation === 'rollback') {
    const rollbackEncoded = process.env.ANDROID_RELEASE_ROLLBACK_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(rollbackEncoded), 'INVALID_ROLLBACK_METADATA_ENCODING')
    let rollback
    try { rollback = JSON.parse(Buffer.from(rollbackEncoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_ROLLBACK_METADATA_ENCODING') }
    const result = restoreAndroidVersionEnv({
      appDir: PRODUCTION_APP_DIR,
      expectedProductionSha,
      backupName: rollback.backupName,
      targetVersionCode: 30,
      code30BackupObjectKey: rollback.code30BackupObjectKey,
    })
    console.log(`PRODUCTION_SHA_VERIFIED=${expectedProductionSha}`)
    console.log(`ANDROID_METADATA_KEYS_RESTORED=${result.changedKeys.length}`)
    console.log(`CODE31_ENV_BACKUP_CREATED=${path.basename(result.backupPath)}`)
    console.log('ANDROID_METADATA_ROLLBACK_ATOMIC=YES')
    return
  }
  requireThat(operation === 'publish', 'INVALID_ANDROID_RELEASE_OPERATION')
  const encoded = process.env.ANDROID_RELEASE_METADATA_B64 ?? ''
  requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 'INVALID_METADATA_ENCODING')
  const expectedCurrentEncoded = process.env.ANDROID_EXPECTED_CURRENT_B64 ?? ''
  let metadata
  try { metadata = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_METADATA_ENCODING') }
  let expectedCurrentMetadata
  if (expectedCurrentEncoded) {
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(expectedCurrentEncoded), 'INVALID_EXPECTED_ANDROID_METADATA_ENCODING')
    try { expectedCurrentMetadata = JSON.parse(Buffer.from(expectedCurrentEncoded, 'base64').toString('utf8')) } catch { throw new Error('INVALID_EXPECTED_ANDROID_METADATA_ENCODING') }
  }
  let rc13Pin
  if (metadata?.ANDROID_VERSION_CODE === 33) {
    const pinEncoded = process.env.ANDROID_RC13_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'RC13_ARTIFACT_PIN_NOT_READY')
    try { rc13Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('RC13_ARTIFACT_PIN_NOT_READY') }
  }
  let rc14Pin
  if (metadata?.ANDROID_VERSION_CODE === 34) {
    const pinEncoded = process.env.ANDROID_RC14_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'RC14_ARTIFACT_PIN_NOT_READY')
    try { rc14Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('RC14_ARTIFACT_PIN_NOT_READY') }
  }
  let beta22Pin
  if (metadata?.ANDROID_VERSION_CODE === 35) {
    const pinEncoded = process.env.ANDROID_BETA22_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA22_ARTIFACT_PIN_NOT_READY')
    try { beta22Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA22_ARTIFACT_PIN_NOT_READY') }
  }
  let beta23Pin
  if (metadata?.ANDROID_VERSION_CODE === 36) {
    const pinEncoded = process.env.ANDROID_BETA23_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA23_ARTIFACT_PIN_NOT_READY')
    try { beta23Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA23_ARTIFACT_PIN_NOT_READY') }
  }
  let beta24Pin
  if (metadata?.ANDROID_VERSION_CODE === 37) {
    const pinEncoded = process.env.ANDROID_BETA24_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA24_ARTIFACT_PIN_NOT_READY')
    try { beta24Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA24_ARTIFACT_PIN_NOT_READY') }
  }
  let beta26Pin
  if (metadata?.ANDROID_VERSION_CODE === 39) {
    const pinEncoded = process.env.ANDROID_BETA26_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA26_ARTIFACT_PIN_NOT_READY')
    try { beta26Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA26_ARTIFACT_PIN_NOT_READY') }
  }
  let beta27Pin
  if (metadata?.ANDROID_VERSION_CODE === 40) {
    const pinEncoded = process.env.ANDROID_BETA27_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA27_ARTIFACT_PIN_NOT_READY')
    try { beta27Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA27_ARTIFACT_PIN_NOT_READY') }
  }
  let beta28Pin
  if (metadata?.ANDROID_VERSION_CODE === 41) {
    const pinEncoded = process.env.ANDROID_BETA28_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA28_ARTIFACT_PIN_NOT_READY')
    try { beta28Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA28_ARTIFACT_PIN_NOT_READY') }
  }
  let beta29Pin
  if (metadata?.ANDROID_VERSION_CODE === 42) {
    const pinEncoded = process.env.ANDROID_BETA29_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA29_ARTIFACT_PIN_NOT_READY')
    try { beta29Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA29_ARTIFACT_PIN_NOT_READY') }
  }
  let beta30Pin
  if (metadata?.ANDROID_VERSION_CODE === 43) {
    const pinEncoded = process.env.ANDROID_BETA30_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA30_ARTIFACT_PIN_NOT_READY')
    try { beta30Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA30_ARTIFACT_PIN_NOT_READY') }
  }
  let beta31Pin
  if (metadata?.ANDROID_VERSION_CODE === 44) {
    const pinEncoded = process.env.ANDROID_BETA31_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA31_ARTIFACT_PIN_NOT_READY')
    try { beta31Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA31_ARTIFACT_PIN_NOT_READY') }
  }
  let beta32Pin
  if (metadata?.ANDROID_VERSION_CODE === 45) {
    const pinEncoded = process.env.ANDROID_BETA32_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA32_ARTIFACT_PIN_NOT_READY')
    try { beta32Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA32_ARTIFACT_PIN_NOT_READY') }
  }
  let beta33Pin
  if (metadata?.ANDROID_VERSION_CODE === 46) {
    const pinEncoded = process.env.ANDROID_BETA33_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA33_ARTIFACT_PIN_NOT_READY')
    try { beta33Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA33_ARTIFACT_PIN_NOT_READY') }
  }
  let beta34Pin
  if (metadata?.ANDROID_VERSION_CODE === 47) {
    const pinEncoded = process.env.ANDROID_BETA34_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA34_ARTIFACT_PIN_NOT_READY')
    try { beta34Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA34_ARTIFACT_PIN_NOT_READY') }
  }
  let beta35Pin
  if (metadata?.ANDROID_VERSION_CODE === 48) {
    const pinEncoded = process.env.ANDROID_BETA35_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA35_ARTIFACT_PIN_NOT_READY')
    try { beta35Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA35_ARTIFACT_PIN_NOT_READY') }
  }
  let beta36Pin
  if (metadata?.ANDROID_VERSION_CODE === 49) {
    const pinEncoded = process.env.ANDROID_BETA36_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA36_ARTIFACT_PIN_NOT_READY')
    try { beta36Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA36_ARTIFACT_PIN_NOT_READY') }
  }
  let beta37Pin
  if (metadata?.ANDROID_VERSION_CODE === 50) {
    const pinEncoded = process.env.ANDROID_BETA37_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA37_ARTIFACT_PIN_NOT_READY')
    try { beta37Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA37_ARTIFACT_PIN_NOT_READY') }
  }
  let beta38Pin
  if (metadata?.ANDROID_VERSION_CODE === 51) {
    const pinEncoded = process.env.ANDROID_BETA38_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA38_ARTIFACT_PIN_NOT_READY')
    try { beta38Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA38_ARTIFACT_PIN_NOT_READY') }
  }
  let beta39Pin
  if (metadata?.ANDROID_VERSION_CODE === 52) {
    const pinEncoded = process.env.ANDROID_BETA39_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA39_ARTIFACT_PIN_NOT_READY')
    try { beta39Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA39_ARTIFACT_PIN_NOT_READY') }
  }
  let beta40Pin
  if (metadata?.ANDROID_VERSION_CODE === 53) {
    const pinEncoded = process.env.ANDROID_BETA40_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA40_ARTIFACT_PIN_NOT_READY')
    try { beta40Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA40_ARTIFACT_PIN_NOT_READY') }
  }
  let beta41Pin
  if (metadata?.ANDROID_VERSION_CODE === 54) {
    const pinEncoded = process.env.ANDROID_BETA41_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA41_ARTIFACT_PIN_NOT_READY')
    try { beta41Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA41_ARTIFACT_PIN_NOT_READY') }
  }
  let beta43Pin
  if (metadata?.ANDROID_VERSION_CODE === 56) {
    const pinEncoded = process.env.ANDROID_BETA43_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA43_ARTIFACT_PIN_NOT_READY')
    try { beta43Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA43_ARTIFACT_PIN_NOT_READY') }
  }
  let beta44Pin
  if (metadata?.ANDROID_VERSION_CODE === 57) {
    const pinEncoded = process.env.ANDROID_BETA44_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA44_ARTIFACT_PIN_NOT_READY')
    try { beta44Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA44_ARTIFACT_PIN_NOT_READY') }
  }
  let beta45Pin
  if (metadata?.ANDROID_VERSION_CODE === 58) {
    const pinEncoded = process.env.ANDROID_BETA45_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA45_ARTIFACT_PIN_NOT_READY')
    try { beta45Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA45_ARTIFACT_PIN_NOT_READY') }
  }
  let beta46Pin
  if (metadata?.ANDROID_VERSION_CODE === 59) {
    const pinEncoded = process.env.ANDROID_BETA46_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA46_ARTIFACT_PIN_NOT_READY')
    try { beta46Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA46_ARTIFACT_PIN_NOT_READY') }
  }
  let beta47Pin
  if (metadata?.ANDROID_VERSION_CODE === 60) {
    const pinEncoded = process.env.ANDROID_BETA47_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA47_ARTIFACT_PIN_NOT_READY')
    try { beta47Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA47_ARTIFACT_PIN_NOT_READY') }
  }
  let beta48Pin
  if (metadata?.ANDROID_VERSION_CODE === 61) {
    const pinEncoded = process.env.ANDROID_BETA48_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA48_ARTIFACT_PIN_NOT_READY')
    try { beta48Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA48_ARTIFACT_PIN_NOT_READY') }
  }
  let beta49Pin
  if (metadata?.ANDROID_VERSION_CODE === 62) {
    const pinEncoded = process.env.ANDROID_BETA49_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA49_ARTIFACT_PIN_NOT_READY')
    try { beta49Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA49_ARTIFACT_PIN_NOT_READY') }
  }
  let beta50Pin
  if (metadata?.ANDROID_VERSION_CODE === 63) {
    const pinEncoded = process.env.ANDROID_BETA50_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA50_ARTIFACT_PIN_NOT_READY')
    try { beta50Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA50_ARTIFACT_PIN_NOT_READY') }
  }
  let beta51Pin
  if (metadata?.ANDROID_VERSION_CODE === 64) {
    const pinEncoded = process.env.ANDROID_BETA51_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA51_ARTIFACT_PIN_NOT_READY')
    try { beta51Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA51_ARTIFACT_PIN_NOT_READY') }
  }
  let beta52Pin
  if (metadata?.ANDROID_VERSION_CODE === 65) {
    const pinEncoded = process.env.ANDROID_BETA52_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA52_ARTIFACT_PIN_NOT_READY')
    try { beta52Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA52_ARTIFACT_PIN_NOT_READY') }
  }
  let beta53Pin
  if (metadata?.ANDROID_VERSION_CODE === 66) {
    const pinEncoded = process.env.ANDROID_BETA53_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA53_ARTIFACT_PIN_NOT_READY')
    try { beta53Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA53_ARTIFACT_PIN_NOT_READY') }
  }
  let beta54Pin
  if (metadata?.ANDROID_VERSION_CODE === 67) {
    const pinEncoded = process.env.ANDROID_BETA54_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA54_ARTIFACT_PIN_NOT_READY')
    try { beta54Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA54_ARTIFACT_PIN_NOT_READY') }
  }
  let beta55Pin
  if (metadata?.ANDROID_VERSION_CODE === 68) {
    const pinEncoded = process.env.ANDROID_BETA55_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA55_ARTIFACT_PIN_NOT_READY')
    try { beta55Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA55_ARTIFACT_PIN_NOT_READY') }
  }
  let beta56Pin
  if (metadata?.ANDROID_VERSION_CODE === 69) {
    const pinEncoded = process.env.ANDROID_BETA56_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA56_ARTIFACT_PIN_NOT_READY')
    try { beta56Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA56_ARTIFACT_PIN_NOT_READY') }
  }
  let beta57Pin
  if (metadata?.ANDROID_VERSION_CODE === 70) {
    const pinEncoded = process.env.ANDROID_BETA57_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA57_ARTIFACT_PIN_NOT_READY')
    try { beta57Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA57_ARTIFACT_PIN_NOT_READY') }
  }
  let beta58Pin
  if (metadata?.ANDROID_VERSION_CODE === 71) {
    const pinEncoded = process.env.ANDROID_BETA58_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA58_ARTIFACT_PIN_NOT_READY')
    try { beta58Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA58_ARTIFACT_PIN_NOT_READY') }
  }
  let beta59Pin
  if (metadata?.ANDROID_VERSION_CODE === 72) {
    const pinEncoded = process.env.ANDROID_BETA59_ARTIFACT_PIN_B64 ?? ''
    requireThat(/^[A-Za-z0-9+/]+={0,2}$/.test(pinEncoded), 'BETA59_ARTIFACT_PIN_NOT_READY')
    try { beta59Pin = JSON.parse(Buffer.from(pinEncoded, 'base64').toString('utf8')) }
    catch { throw new Error('BETA59_ARTIFACT_PIN_NOT_READY') }
  }
  const result = configureAndroidVersionEnv({
    appDir: PRODUCTION_APP_DIR,
    expectedProductionSha,
    metadata,
    expectedCurrentMetadata,
    rc13Pin,
    rc14Pin,
    beta22Pin,
    beta23Pin,
    beta24Pin,
    beta26Pin,
    beta27Pin,
    beta28Pin,
    beta29Pin,
    beta30Pin,
    beta31Pin,
    beta32Pin,
    beta33Pin,
    beta34Pin,
    beta35Pin,
    beta36Pin,
    beta37Pin,
    beta38Pin,
    beta39Pin,
    beta40Pin,
    beta41Pin,
    beta43Pin,
    beta44Pin,
    beta45Pin,
    beta46Pin,
    beta47Pin,
    beta48Pin,
    beta49Pin,
    beta50Pin,
    beta51Pin,
    beta52Pin,
    beta53Pin,
    beta54Pin,
    beta55Pin,
    beta56Pin,
    beta57Pin,
    beta58Pin,
    beta59Pin,
  })
  console.log(`PRODUCTION_SHA_VERIFIED=${expectedProductionSha}`)
  console.log(`ANDROID_METADATA_KEYS_UPDATED=${result.changedKeys.length}`)
  console.log(`ENV_BACKUP_CREATED=${path.basename(result.backupPath)}`)
  console.log('ENV_UPDATE_ATOMIC=YES')
}

if (process.argv[1] === '-' || (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  try {
    main()
  } catch (error) {
    const code = error instanceof Error ? error.message : 'UNKNOWN_ERROR'
    console.error(`ANDROID_METADATA_UPDATE_FAILED=${code}`)
    process.exitCode = 1
  }
}
