import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  DAILY_PRESCRIPTION_THEMES,
  DAILY_PRESCRIPTION_THEME_META,
  DEFAULT_DAILY_PRESCRIPTION_THEME,
  normalizeDailyPrescriptionTheme,
  resolveDailyPrescriptionTheme,
} from '../lib/daily-prescription-theme'

const read = (path: string) => readFileSync(path, 'utf8')

test('款式标识归一化：未知值安全回退标准版，历史用户与新用户默认一致', () => {
  assert.deepEqual([...DAILY_PRESCRIPTION_THEMES], ['CLASSIC', 'CLINIC_MINIMAL'])
  assert.equal(DEFAULT_DAILY_PRESCRIPTION_THEME, 'CLASSIC')
  assert.equal(normalizeDailyPrescriptionTheme('CLASSIC'), 'CLASSIC')
  assert.equal(normalizeDailyPrescriptionTheme(' clinic_minimal '), 'CLINIC_MINIMAL')
  assert.equal(normalizeDailyPrescriptionTheme('unknown'), null)
  assert.equal(normalizeDailyPrescriptionTheme(null), null)
  assert.equal(normalizeDailyPrescriptionTheme(42), null)
  assert.equal(resolveDailyPrescriptionTheme(undefined), 'CLASSIC')
  assert.equal(resolveDailyPrescriptionTheme('CLINIC_MINIMAL'), 'CLINIC_MINIMAL')
  assert.equal(DAILY_PRESCRIPTION_THEME_META.CLINIC_MINIMAL.name, '简洁版')
  assert.equal(DAILY_PRESCRIPTION_THEME_META.CLASSIC.name, '标准版')
})

test('偏好存储复用单表按用户唯一，默认 CLASSIC 且不修改处方与奖励数据', () => {
  const schema = read('prisma/schema.prisma')
  const migration = read('prisma/migrations/20261203150000_add_daily_prescription_theme/migration.sql')

  assert.match(schema, /model UserDisplayPreference \{/)
  assert.match(schema, /dailyPrescriptionTheme DailyPrescriptionTheme @default\(CLASSIC\)/)
  assert.match(schema, /userId\s+String\s+@unique/)
  assert.match(schema, /enum DailyPrescriptionTheme \{\s+CLASSIC\s+CLINIC_MINIMAL\s+\}/)
  assert.match(schema, /UserDisplayPreference\s+UserDisplayPreference\?/)
  // 二维码表之外的处方/奖励结构不得被改动。
  assert.doesNotMatch(schema, /model DailyPrescription\b|model PrescriptionTheme\b/)

  assert.match(migration, /CREATE TABLE `UserDisplayPreference`/)
  assert.match(migration, /`dailyPrescriptionTheme` ENUM\('CLASSIC', 'CLINIC_MINIMAL'\) NOT NULL DEFAULT 'CLASSIC'/)
  assert.match(migration, /UNIQUE INDEX `UserDisplayPreference_userId_key`\(`userId`\)/)
  assert.match(migration, /ON DELETE CASCADE ON UPDATE CASCADE/)
  assert.doesNotMatch(migration, /ALTER TABLE `EntertainmentDailyDraw`|DROP TABLE|DELETE FROM/)
})

test('偏好接口只允许本人读写，并带私有缓存头与异常回退', () => {
  const route = read('app/api/profile/prescription-theme/route.ts')
  const server = read('lib/daily-prescription-theme-server.ts')

  assert.match(route, /requireUser\(\)/)
  assert.match(route, /rejectInvalidRequestOrigin\(request\)/)
  assert.match(route, /isDailyPrescriptionTheme\(body\.theme\)/)
  assert.match(route, /status: 400/)
  assert.match(route, /status: 503/)
  assert.match(route, /private, no-store, max-age=0/)
  assert.doesNotMatch(route, /searchParams|userId.*body/)
  assert.match(server, /prisma\.userDisplayPreference\.findUnique/)
  assert.match(server, /where: \{ userId \}/)
  assert.match(server, /upsert\(/)
  assert.match(server, /catch \(error\)[\s\S]*return DEFAULT_DAILY_PRESCRIPTION_THEME/)
})

test('简洁版是独立渲染模块，编号固定在图片底部且内容与标准版一致', () => {
  const minimal = read('lib/prescription-canvas-minimal.ts')
  const canvas = read('lib/prescription-canvas.ts')

  assert.match(minimal, /prescriptionArtworkTexts\(data\)/)
  assert.match(minimal, /CLINIC_MINIMAL_THEME_TOKENS/)
  // 纯白纸张 + 黑色油墨，不再保留米色或红色强调。
  assert.match(minimal, /paper: '#FCFCFC'/)
  assert.match(minimal, /ink: '#121212'/)
  assert.doesNotMatch(minimal, /#8C2F2F|#FBF8F1|accent:/)
  // 纸纤维必须在 canvas 内生成，随导出图片一起渲染。
  assert.match(minimal, /createImageData\(TEXTURE_WIDTH, TEXTURE_HEIGHT\)/)
  assert.match(minimal, /drawImage\(getPaperTexture\(\)/)
  assert.doesNotMatch(minimal, /https?:\/\/|url\(/)
  // 灰度头像与首字占位，避免空白块。
  assert.match(minimal, /filter = 'grayscale\(1\)/)
  assert.match(minimal, /Array\.from\(data\.user\.nickname\.trim\(\)\)\[0\]/)
  // 编号绘制锚点在画布底部区域，且位于页脚线之下。
  assert.match(minimal, /drawRule\(context, 1338/)
  assert.match(minimal, /context\.translate\(marginLeft, 1424\)/)
  assert.match(minimal, /drawLines\(context, \[texts\.code\]/)
  assert.match(minimal, /canvas\.height = Math\.round\(PRESCRIPTION_IMAGE_HEIGHT \* scale\)/)
  // 标准版默认值不变，仍走原有渲染路径。
  assert.match(canvas, /export function drawPrescriptionCanvas/)
  assert.match(canvas, /theme === 'CLINIC_MINIMAL'/)
  assert.match(canvas, /: drawPrescriptionCanvas\(canvas, data, \{ avatar \}\)/)
})

test('处方架按页读取结构化历史，切换款式不重新请求也不重新生成处方', () => {
  const shelf = read('components/games/PrescriptionShelf.tsx')
  const detail = read('components/games/DailyPrescriptionDetail.tsx')
  const historyPage = read('app/prescription/history/page.tsx')

  assert.match(shelf, /SHELF_PAGE_SIZE = 6/)
  assert.match(shelf, /\/api\/entertainment\/daily-draw\/history\?page=\$\{page\}&limit=\$\{SHELF_PAGE_SIZE\}/)
  assert.match(shelf, /useEffect\(\(\) => \{\s+void loadPage\(1\)/)
  assert.match(shelf, /\}, \[loadPage, refreshKey\]\)/)
  assert.match(shelf, /<PrescriptionArtwork data=\{record\} theme=\{theme\} scale=\{0\.42\} \/>/)
  assert.match(shelf, /data-prescription-shelf-more/)
  assert.doesNotMatch(shelf, /method: 'POST'|daily-draw'\)|issueDailyDraw/)

  // 账户默认、当前展示、临时预览三态独立。
  assert.match(detail, /const \[accountTheme, setAccountTheme\]/)
  assert.match(detail, /const \[previewTheme, setPreviewTheme\]/)
  assert.match(detail, /const displayTheme = previewTheme/)
  assert.match(detail, /临时预览，未保存/)
  assert.match(detail, /<PrescriptionShelf theme=\{displayTheme\} refreshKey=\{shelfVersion\} pendingDate=\{claimPrint\?\.dateKey\} \/>/)
  assert.match(detail, /cache: 'no-store'/)

  // 历史页使用账户默认款式重新渲染，但读取的是同一批历史记录。
  assert.match(historyPage, /getUserDailyPrescriptionTheme\(user\.id\)/)
  assert.match(historyPage, /<PrescriptionArtwork data=\{record\} theme=\{theme\} \/>/)
  assert.doesNotMatch(historyPage, /issueEntertainmentDailyDraw|createDraw/)
})

test('每日处方 App 接口保持原样，款式偏好不参与原生端渲染', () => {
  const drawRoute = read('app/api/entertainment/daily-draw/route.ts')
  const historyRoute = read('app/api/entertainment/daily-draw/history/route.ts')

  assert.doesNotMatch(drawRoute, /theme|prescription-theme|displayPreference/)
  assert.doesNotMatch(historyRoute, /theme|displayPreference/)
  assert.match(drawRoute, /getEntertainmentDailyDrawStatus|issueEntertainmentDailyDraw/)
  assert.match(historyRoute, /getEntertainmentDailyDrawHistory/)
})
