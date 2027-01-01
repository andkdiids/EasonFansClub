import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { ANGEL_GIFT_PROBABILITY_TOTAL, angelGiftProbabilityText, parseAngelGiftProbability } from '@/lib/angel-gift-probability'
import { resolveBadgeAcquisitionDescription } from '@/lib/badge-acquisition'

const root = process.cwd()
const read = (file: string) => readFileSync(join(root, file), 'utf8')
const angelGiftManager = read('app/admin/angel-gift/AngelGiftAdminManager.tsx')
const pharmacy = read('lib/pharmacy.ts')
const badgeService = read('lib/badge-service.ts')
const badgeAdminManager = read('app/admin/badges/BadgeAdminManager.tsx')

test('后台奖池有两个明确的添加入口', () => {
  assert.match(angelGiftManager, /添加勋章/)
  assert.match(angelGiftManager, /添加挂号费/)
  assert.doesNotMatch(angelGiftManager, /奖品类型[\s\S]{0,300}<select/)
})

test('Badge selector 使用 checkbox 多选并展示完整 Badge 信息', () => {
  assert.match(angelGiftManager, /type="checkbox"/)
  assert.match(angelGiftManager, /selectedBadgeIds/)
  assert.match(angelGiftManager, /badge\.name/)
  assert.match(angelGiftManager, /badge\.code/)
  assert.match(angelGiftManager, /badge\.rarity/)
  assert.match(angelGiftManager, /badge\.iconUrl/)
  assert.match(angelGiftManager, /acquisitionText\(badge\.acquisitionDescription\)/)
  assert.match(angelGiftManager, /暂无自动获取规则/)
})

test('Badge selector 使用一次 badgeIds 批量提交并阻止当前主题重复项', () => {
  assert.match(angelGiftManager, /badgeIds: selectedBadgeIds/)
  assert.match(angelGiftManager, /joinedBadgeIds\.has\(badge\.id\)/)
  assert.match(angelGiftManager, /disabled=\{joined\}/)
  assert.match(angelGiftManager, /createPharmacyPrizes|campaigns\/\$\{selectedId\}\/prizes/)
})

test('系列成员与全收集奖励共用 Badge 资料选择，并允许空搜索加载全部结果', () => {
  assert.match(angelGiftManager, /aria-label="系列勋章配置"/)
  assert.match(angelGiftManager, /badgeSelectorPurpose === 'MEMBER'/)
  assert.match(angelGiftManager, /badgeSelectorPurpose === 'REWARD'/)
  assert.match(angelGiftManager, /留空搜索会显示全部可用 Badge/)
  assert.match(angelGiftManager, /onClick=\{openCollectionRewardSelector\}/)
  assert.doesNotMatch(angelGiftManager, /<select[^>]+全收集奖励勋章/)
})

test('主题视觉图使用专用上传组件和现有变体上传管线，不再手填 URL', () => {
  const uploader = read('components/AngelGiftImageUploader.tsx')
  const route = read('app/api/admin/angel-gift/visual-image/route.ts')
  assert.match(angelGiftManager, /AngelGiftImageUploader/)
  assert.doesNotMatch(angelGiftManager, /主题视觉图 URL/)
  assert.match(uploader, /替换图片/)
  assert.match(uploader, /移除/)
  assert.match(route, /requireAdmin\('angel_gift_manage'\)/)
  assert.match(route, /uploadImageVariantFamily/)
  assert.match(route, /uploadSiteImage/)
})

test('主题列表展示系列普通款、隐藏款数量和全收集奖励名称', () => {
  assert.match(angelGiftManager, /系列勋章 \{campaign\.seriesBadgeCount\}/)
  assert.match(angelGiftManager, /普通 \{campaign\.seriesNormalCount\}/)
  assert.match(angelGiftManager, /隐藏 \{campaign\.seriesHiddenCount\}/)
  assert.match(angelGiftManager, /全收集奖励：\{campaign\.collectionRewardBadgeName/)
  assert.match(pharmacy, /seriesBadgeCount/)
  assert.match(pharmacy, /collectionRewardBadgeName/)
})

test('POINTS 表单支持任意多条自定义金额', () => {
  assert.match(angelGiftManager, /添加挂号费奖品/)
  assert.match(angelGiftManager, /奖励挂号费/)
  assert.match(angelGiftManager, /rewardAmount/)
  assert.match(angelGiftManager, /同一主题可以添加任意多条不同金额的 POINTS Prize/)
})

test('后台奖品信息只展示一次，移动端无需横向滑动或逐项保存', () => {
  assert.match(angelGiftManager, /aria-label="奖品列表"/)
  assert.match(angelGiftManager, /配置概率（%）/)
  assert.match(angelGiftManager, /inputMode="decimal"/)
  assert.match(angelGiftManager, /统一保存概率/)
  assert.doesNotMatch(angelGiftManager, /min-w-\[760px\]|统一初始权重/)
  assert.match(angelGiftManager, /totalUnits === ANGEL_GIFT_PROBABILITY_TOTAL/)
})

test('直接保存小数百分比，精确验证 100%，而不是归一化输入', () => {
  assert.deepEqual(['12.5', '37.125', '50.375'].map(parseAngelGiftProbability), [125000, 371250, 503750])
  assert.equal(['12.5', '37.125', '50.375'].reduce((sum, value) => sum + (parseAngelGiftProbability(value) ?? 0), 0), ANGEL_GIFT_PROBABILITY_TOTAL)
  assert.equal(parseAngelGiftProbability('0'), 0)
  assert.equal(parseAngelGiftProbability('100.0000'), ANGEL_GIFT_PROBABILITY_TOTAL)
  assert.deepEqual(['', '-1', '100.0001', '0.00001', 'abc', '1e2', 12].map(parseAngelGiftProbability), Array(7).fill(null))
  assert.equal(angelGiftProbabilityText(1000000), '100')
  assert.equal(angelGiftProbabilityText(125000), '12.5')
})

test('不同 Theme 的 Prize 查询严格使用 campaignId 隔离', () => {
  assert.match(pharmacy, /pharmacyCampaign\.findUnique\(\{ where: \{ id: campaignId \}/)
  assert.match(pharmacy, /pharmacyDraw\.count\(\{ where: \{ voidedAt: null, campaignId \}/)
  assert.match(pharmacy, /getEnabledPrizePool\(db, campaignId\)/)
  assert.match(pharmacy, /where: \{ campaignId, enabled: true \}/)
})

test('Angel Gift Badge 来源由管理端动态 resolver 派生，后台实际渲染 resolved 结果', () => {
  assert.match(badgeService, /badgeAdminDisplaySelect/)
  assert.match(badgeService, /badgeAdminDisplaySelect[\s\S]*PharmacyPrize:[\s\S]*type: 'BADGE'/)
  assert.match(badgeService, /resolveAdminBadgeAcquisition/)
  assert.match(badgeAdminManager, /resolvedAcquisitionDescription/)
  assert.match(badgeAdminManager, /当前最终获取方式/)
  assert.match(badgeAdminManager, /const condition = badge\.resolvedAcquisitionDescription \|\| badge\.acquisitionDescription/)
  assert.match(badgeAdminManager, /title=\{condition\}[^\n]*>\{condition\}<\/p>/)
})

test('Badge 的其他来源在 resolver 中保留，并按最后有效来源清理 Angel Gift 文案', () => {
  const withOtherRule = resolveBadgeAcquisitionDescription({ storedDescription: '参加活动后获得', hasAngelGiftPrize: true })
  assert.equal(withOtherRule, '参加活动后获得\n于「天使的礼物」执药获得')
  const afterLastPool = resolveBadgeAcquisitionDescription({ storedDescription: '参加活动后获得', hasAngelGiftPrize: false })
  assert.equal(afterLastPool, '参加活动后获得')
  const angelGiftOnlyRemoved = resolveBadgeAcquisitionDescription({ storedDescription: '于「天使的礼物」执药获得', hasAngelGiftPrize: false })
  assert.equal(angelGiftOnlyRemoved, null)
})

test('服务器仍控制实际开奖概率和加权选择', () => {
  assert.match(pharmacy, /function calculatePharmacyProbability|export function calculatePharmacyProbability/)
  assert.match(pharmacy, /function chooseWeightedPharmacyPrize|export function chooseWeightedPharmacyPrize/)
  assert.match(pharmacy, /randomInt\(pool\.totalWeight\)/)
  assert.match(pharmacy, /savePharmacyPrizeProbabilities/)
  assert.match(pharmacy, /total !== ANGEL_GIFT_PROBABILITY_TOTAL/)
})
