import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const root = process.cwd()
const read = (file: string) => readFileSync(join(root, file), 'utf8')

test('活动详情把顶部操作、报名福利和活动详情组织为唯一信息层级', () => {
  const detail = read('components/activities/ActivityDetailView.tsx')
  const registration = read('components/activities/ActivityRegistrationButton.tsx')

  assert.match(detail, /activity-detail-topbar/)
  assert.match(detail, /← 返回活动中心/)
  assert.equal((detail.match(/<ActivityShareButton/g) || []).length, 1)
  assert.equal((detail.match(/<ActivityLotteryPanel/g) || []).length, 1)
  assert.match(detail, /activity-detail-lottery[^\n]*<ActivityLotteryPanel/)
  assert.match(detail, /<ActivityBenefits items=\{benefits\}/)
  assert.match(detail, /活动详情/)
  assert.ok(detail.indexOf('activity-detail-topbar') < detail.indexOf('<ActivityLotteryPanel'))
  assert.ok(detail.indexOf('<ActivityRegistrationButton') < detail.indexOf('<ActivityBenefits'))
  assert.match(detail, /activity-detail-rail[\s\S]*<ActivityBenefits/)
  assert.ok(detail.indexOf('className="activity-detail-story"') < detail.indexOf('<ActivityLotteryPanel'))
  assert.doesNotMatch(detail, /mt-8 flex flex-wrap items-center gap-3 border-t/)
  assert.match(registration, /报名即代表兑换本活动物料 ×1/)
  assert.doesNotMatch(registration, /mt-4 rounded-xl border border-\[var\(--border\)\] bg-\[var\(--surface\)\]/)
})

test('活动详情不让海报跨行挤压正文与抽奖，并提供首屏定位入口', () => {
  const css=read('app/globals.css')
  const detail=read('components/activities/ActivityDetailView.tsx')
  assert.match(css, /\.activity-detail-overview\s*\{[\s\S]*grid-template-columns:/)
  assert.match(css, /\.activity-detail-content\s*\{[^\n]*grid-template-columns: minmax\(0, 1fr\) minmax\(0, \.84fr\)/)
  assert.doesNotMatch(css, /"poster main" "poster aside"/)
  assert.match(detail, /aria-label="活动内容导航"/)
  assert.match(detail, /href="#activity-lottery"/)
  assert.match(detail, /id="activity-lottery"/)
  assert.match(detail, /data-has-lottery=\{hasStandardLottery\}/)
})