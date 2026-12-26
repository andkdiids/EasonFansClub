import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { getShanghaiWeekKey } from '../lib/community-rewards'
import { getRegistrationFeeHistoryWindow } from '../lib/registration-fee'
import { GROWTH_TASKS } from '../lib/growth-tasks/registry'
import { DAILY_FEE_GROWTH_TASK_CODES, buildRegistrationFeeBreakdown } from '../lib/registration-fee-sources'

const read = (path: string) => readFileSync(path, 'utf8')

test('挂号费记录筛选使用北京时间的今日、昨日、本周和自定义日期边界', () => {
  const now = new Date('2026-09-10T04:00:00.000Z')

  const today = getRegistrationFeeHistoryWindow({ range: 'today', now })
  assert.equal(today.dateKey, '2026-09-10')
  assert.equal(today.start?.toISOString(), '2026-09-09T16:00:00.000Z')
  assert.equal(today.end?.toISOString(), now.toISOString())

  const yesterday = getRegistrationFeeHistoryWindow({ range: 'yesterday', now })
  assert.equal(yesterday.dateKey, '2026-09-09')
  assert.equal(yesterday.start?.toISOString(), '2026-09-08T16:00:00.000Z')
  assert.equal(yesterday.end?.toISOString(), '2026-09-09T16:00:00.000Z')

  const week = getRegistrationFeeHistoryWindow({ range: 'week', now })
  assert.equal(week.dateKey, getShanghaiWeekKey(now))
  assert.equal(week.dateKey, '2026-09-07')
  assert.equal(week.start?.toISOString(), '2026-09-06T16:00:00.000Z')
  assert.equal(week.end?.toISOString(), '2026-09-13T16:00:00.000Z')

  const custom = getRegistrationFeeHistoryWindow({ range: 'date', dateKey: '2026-09-01', now })
  assert.equal(custom.dateKey, '2026-09-01')
  assert.equal(custom.start?.toISOString(), '2026-08-31T16:00:00.000Z')
  assert.equal(custom.end?.toISOString(), '2026-09-01T16:00:00.000Z')
  assert.throws(() => getRegistrationFeeHistoryWindow({ range: 'date', dateKey: '2026-02-30' }), /INVALID_REGISTRATION_FEE_HISTORY_DATE/)
})

test('Growth 面板把余额、记录入口和动态每日进度放在正确区域', () => {
  const panel = read('components/GrowthPanel.tsx')
  const dialog = read('components/RegistrationFeeHistoryDialog.tsx')
  const route = read('app/api/points/history/route.ts')

  assert.match(panel, /className="growth-asset-row"/)
  assert.match(panel, /医保余额[\s\S]*overview\.points/)
  assert.match(panel, /growth-balance[\s\S]*growth-today-earned[\s\S]*growth-fee-history-trigger/)
  assert.match(panel, /今日获取[\s\S]*\+\{overview\.todayEarned\}/)
  assert.match(panel, /setFeeHistoryOpen\(true\)/)
  assert.match(panel, /挂号费记录/)
  assert.match(read('app/globals.css'), /\.growth-today-earned[\s\S]*white-space:nowrap/)
  assert.doesNotMatch(panel, /<div className="growth-summary-line"><span>今日<\/span>/)
  assert.match(panel, /growth-core-title-progress[\s\S]*completedToday[\s\S]*totalTodayTasks/)
  assert.match(dialog, /createPortal/)
  const filterDefinitions=read('lib/registration-fee-constants.ts')
  assert.match(filterDefinitions,/全部历史/)
  assert.match(filterDefinitions,/今日/)
  assert.match(filterDefinitions,/昨日/)
  assert.match(filterDefinitions,/本周/)
  const sharedFilters=read('components/RegistrationFeeSourceSummary.tsx')
  assert.match(dialog, /RegistrationFeeHistoryFilters[\s\S]*onChooseDate=\{openCalendar\}/)
  assert.match(read('app/registration-fee/RegistrationFeeHistoryClient.tsx'), /RegistrationFeeHistoryFilters/)
  assert.match(sharedFilters,/REGISTRATION_FEE_DATE_OPTIONS/)
  assert.match(sharedFilters, /选择日期/)
  assert.match(dialog, /onScroll=\{handleListScroll\}/)
  assert.match(dialog, /range: nextRange/)
  assert.doesNotMatch(dialog, /type="date"/)
  assert.match(route, /searchParams\.get\('range'\)/)
  assert.match(route, /searchParams\.get\('date'\)/)
})


test('daily source codes track the real growth registry and unknown category aggregation never loses signed movements',()=>{
  const codes=GROWTH_TASKS.filter(task=>task.frequency==='daily'&&!['DAILY_CHECKIN','DAILY_PRESCRIPTION'].includes(task.code)).map(task=>task.code).sort()
  assert.deepEqual(codes,[...DAILY_FEE_GROWTH_TASK_CODES].sort())
  const summary=buildRegistrationFeeBreakdown([
    {category:'checkin',count:BigInt(2),income:BigInt(14),expense:BigInt(7)},
    {category:'future',count:BigInt(2),income:BigInt(8),expense:BigInt(9)},
  ],new Date('2026-09-10T00:00:00.000Z'))
  assert.deepEqual(summary.total,{count:4,income:22,expense:16,net:6})
  assert.deepEqual(summary.sources.find(source=>source.category==='other'),{category:'other',count:2,income:8,expense:9,net:-1})
})
