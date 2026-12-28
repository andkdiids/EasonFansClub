import assert from 'node:assert/strict'
import test from 'node:test'
import { getCollectionSeriesProgress, getNoTargetsSeriesProgress, getSeriesProgressUi, getVisitorSeriesProgress } from '../lib/badge-series-progress'

const target = (id: string, visibility = 'PUBLIC', overrides = {}) => ({ id, seriesId: 'series', isEnabled: true, isActive: true, countsTowardSeriesCompletion: true, visibility, ...overrides })

test('legacy numeric series progress never reaches 100 when undisclosed required members remain', () => {
  const publicBadges = [target('a'), target('b')]
  const secret = target('s', 'SECRET'), hidden = target('h', 'HIDDEN')
  const reward = target('r', 'SECRET')
  const baseline = getCollectionSeriesProgress([...publicBadges, secret, reward], 'series', new Set(['a', 'b']), reward.id)
  assert.deepEqual(baseline, { collected: 2, total: 2, percentage: 99, completed: false, displayPercentage: null, completionState: 'INCOMPLETE_UNDISCLOSED' })
  assert.deepEqual(getCollectionSeriesProgress([...publicBadges, secret, hidden, reward], 'series', new Set(['a', 'b']), reward.id), baseline)
  assert.deepEqual(getSeriesProgressUi(baseline!), { summary: '已获得 2 枚', status: '尚未集齐', percentage: null })
  assert.equal(getCollectionSeriesProgress([secret], 'series', new Set()), null)
})

test('normal partial and actually complete progress share exclusion rules and the reward is not required', () => {
  const a = target('a'), b = target('b'), s = target('s','SECRET'), h = target('h','HIDDEN')
  const reward = target('r','SECRET'), ignored = [target('inactive','SECRET',{isActive:false}),target('disabled','SECRET',{isEnabled:false}),target('non-target','SECRET',{countsTowardSeriesCompletion:false}),target('other','SECRET',{seriesId:'other'})]
  const badges=[a,b,s,h,reward,...ignored]
  assert.deepEqual(getCollectionSeriesProgress(badges,'series',new Set(['a']),reward.id),{collected:1,total:2,percentage:50,completed:false,displayPercentage:50,completionState:'INCOMPLETE'})
  const complete=getCollectionSeriesProgress(badges,'series',new Set(['a','b','s','h']),reward.id)
  assert.deepEqual(complete,{collected:4,total:4,percentage:100,completed:true,displayPercentage:100,completionState:'COMPLETE'})
  assert.deepEqual(getSeriesProgressUi(complete!),{summary:'4 / 4',status:'已完成',percentage:100})
})

test('visitor-visible and empty collections never imply full completion or a hidden target count', () => {
  const visitor = getVisitorSeriesProgress(2)
  assert.equal(visitor.completed,false); assert.equal(visitor.displayPercentage,null); assert.ok(visitor.percentage<100)
  assert.deepEqual(getSeriesProgressUi(visitor),{summary:'已公开 2 枚',status:'仅展示可见收藏',percentage:null})
  assert.deepEqual(getSeriesProgressUi(getNoTargetsSeriesProgress()),{summary:'暂无收藏目标',status:'',percentage:null})
  assert.equal(getSeriesProgressUi({collected:2,total:2,percentage:100,completed:false}).percentage,null)
})
