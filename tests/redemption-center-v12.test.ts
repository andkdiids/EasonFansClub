import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const root = process.cwd()
const read = (relative: string) => readFileSync(join(root, relative), 'utf8')

const COMPONENT = 'app/admin/redemption-codes/RedemptionCodeAdminManager.tsx'
const SERVICE = 'lib/redemption-center.ts'
const LIST_ROUTE = 'app/api/admin/redemption-codes/route.ts'
const ITEM_ROUTE = 'app/api/admin/redemption-codes/[campaignId]/route.ts'
const SCHEMA = 'prisma/schema.prisma'
const MIGRATION = 'prisma/migrations/20261203100000_add_redemption_campaign_archived/migration.sql'
const AUDIT = 'lib/admin-audit.ts'

test('V1.2 根因修复：loadCampaigns 不再依赖 selectedId', () => {
  const component = read(COMPONENT)
  const loadBlock = component.match(/const loadCampaigns = useCallback\([\s\S]*?\}, \[selectCampaign\]\)/)
  assert.ok(loadBlock, 'loadCampaigns 只依赖稳定的 selectCampaign')
  assert.doesNotMatch(loadBlock![0], /selectedId/)
  assert.match(component, /if \(preferredId === undefined\) selectCampaign\(list\[0\]\?\.id \?\? null\)/)
  assert.doesNotMatch(loadBlock![0], /selectCampaign\(preferredId\)/)
  assert.match(component, /const selectCampaign = useCallback\([\s\S]*?selectedIdRef\.current = id[\s\S]*?detailRequest\.current \+= 1[\s\S]*?setSelectedId\(id\)[\s\S]*?\}, \[\]\)/)
  assert.doesNotMatch(loadBlock![0], /preferredId \?\? selectedId/)
})

test('V1.2 显式 CREATE / EDIT 状态分离', () => {
  const component = read(COMPONENT)
  assert.match(component, /type ViewMode = 'create' \| 'edit'/)
  assert.match(component, /const mode: ViewMode = creating \? 'create' : 'edit'/)
  assert.match(component, /mode === 'create' \? '新建活动' : detail \? `编辑：\$\{detail\.name\}` : '活动配置'/)
  assert.match(component, /function startCreate\(\)/)
  assert.match(component, /setCreating\(true\)\s+selectCampaign\(null\)\s+setDetail\(null\)\s+setDraft\(emptyDraft\(\)\)/)
  assert.match(component, /function cancelCreate\(\)/)
  assert.match(component, /新建活动尚未保存，确定取消吗？/)
})

test('V1.2 创建调用 POST，编辑调用 PATCH，防重复提交', () => {
  const component = read(COMPONENT)
  assert.match(component, /fetch\(creating \? '\/api\/admin\/redemption-codes' : `\/api\/admin\/redemption-codes\/\$\{detail\?\.id\}`/)
  assert.match(component, /method: creating \? 'POST' : 'PATCH'/)
  assert.match(component, /if \(saving\) return/)
  assert.match(component, /if \(saving \|\| deleting\) return/)
  assert.match(component, /setCreating\(false\)\s+selectCampaign\(data\.campaign\.id\)\s+setDetail\(data\.campaign\)/)
  assert.match(component, /await loadCampaigns\(data\.campaign\.id\)/)
})

test('迟到的活动详情不能替换当前活动或写入错误的生成端点', () => {
  const component = read(COMPONENT)
  assert.match(component, /loadedDetail\?\.id === selectedId \? loadedDetail : null/)
  assert.match(component, /sequence !== detailRequest\.current \|\| selectedIdRef\.current !== campaignId/)
  assert.match(component, /!detail \|\| detail\.id !== selectedIdRef\.current \|\| generating \|\| saving \|\| deleting/)
  assert.match(component, /\/api\/admin\/redemption-codes\/\$\{detail\.id\}\/generate/)
})

test('V1.2 删除二次确认弹窗显示全部关键统计', () => {
  const component = read(COMPONENT)
  assert.match(component, /setDeleteTarget\(detail\)/)
  assert.match(component, /role="dialog" aria-modal="true" aria-label="删除活动确认"/)
  assert.match(component, /活动：\{deleteTarget\.name\}/)
  assert.match(component, /已生成兑换码/)
  assert.match(component, /deleteTarget\.stats\?\.total \?\? 0/)
  assert.match(component, /deleteTarget\.stats\?\.redeemed \?\? 0/)
  assert.match(component, /deleteTarget\.stats\?\.unused \?\? 0/)
  assert.match(component, /deleteTarget\.stats\?\.records \?\? 0/)
  assert.match(component, /确认归档|确认删除/)
  assert.doesNotMatch(component, /onClick=\{\(\) => setDeleteTarget\(detail\)\}[\s\S]{0,200}window\.confirm/)
})

test('V1.2 归档活动默认隐藏，提供历史归档入口', () => {
  const component = read(COMPONENT)
  assert.match(component, /const \[includeArchived, setIncludeArchived\] = useState\(false\)/)
  assert.match(component, /查看历史归档活动/)
  assert.match(component, /void loadCampaigns\(undefined, next\)/)
  assert.match(component, /此活动已归档。兑换码不可再兑换/)
  const service = read(SERVICE)
  assert.match(service, /where: options\.includeArchived \? undefined : \{ status: \{ not: 'ARCHIVED' \} \}/)
  const route = read(LIST_ROUTE)
  assert.match(route, /searchParams\.get\('includeArchived'\) === '1'/)
  assert.match(route, /listRedemptionCampaigns\(\{ includeArchived \}\)/)
})

test('V1.2 服务端删除/归档事务与安全规则', () => {
  const service = read(SERVICE)
  assert.match(service, /export async function deleteOrArchiveRedemptionCampaign/)
  assert.match(service, /outcome: 'deleted' \| 'archived'/)
  assert.match(service, /if \(codeCount === 0 && recordCount === 0\)/)
  assert.match(service, /tx\.redemptionCampaign\.delete/)
  assert.match(service, /tx\.redemptionCampaign\.update\(\{[\s\S]*?status: 'ARCHIVED'/)
  assert.match(service, /= recordCount > 0 \? 'HAS_RECORDS' : 'HAS_CODES'/)
  assert.match(service, /P2003/)
  assert.match(service, /CAMPAIGN_HAS_ACTIVITY/)
  const fn = service.match(/export async function deleteOrArchiveRedemptionCampaign[\s\S]*?\n\}/)?.[0] || ''
  assert.match(fn, /prisma\.\$transaction/)
  assert.match(fn, /tx\.redemptionCode\.count/)
  assert.match(fn, /tx\.redemptionRecord\.count/)
})

test('V1.2 归档后兑换与生成均被拒绝，奖励账务不受影响', () => {
  const service = read(SERVICE)
  assert.match(service, /if \(campaign\.status === 'ARCHIVED'\) throw new RedemptionCenterError\('CAMPAIGN_ARCHIVED', '活动已归档，兑换码不可使用'\)/)
  assert.match(service, /if \(campaign\.status === 'ARCHIVED'\) throw new RedemptionCenterError\('CAMPAIGN_ARCHIVED', '已归档活动不能继续生成兑换码'\)/)
  assert.doesNotMatch(service, /deleteMany\(\{ where: \{ campaignId \}\\}\)/)
  assert.doesNotMatch(service, /redemptionRecord\.delete/)
})

test('V1.2 ARCHIVED 状态仅由专用流程产生，普通编辑不可设置', () => {
  const service = read(SERVICE)
  assert.match(service, /if \(base\?\.status === 'ARCHIVED'\)/)
  assert.match(service, /已归档活动不能恢复或改状态/)
  assert.match(service, /归档状态只能通过删除活动操作产生/)
})

test('V1.2 ARCHIVED 枚举与 full-DB migration', () => {
  const schema = read(SCHEMA)
  const enumBlock = schema.match(/enum RedemptionCampaignStatus \{[\s\S]*?\}/)?.[0] || ''
  assert.match(enumBlock, /ARCHIVED/)
  const migration = read(MIGRATION)
  assert.match(migration, /ALTER TABLE `RedemptionCampaign`/)
  assert.match(migration, /ENUM\('DRAFT', 'ACTIVE', 'PAUSED', 'ENDED', 'ARCHIVED'\)/)
})

test('V1.2 服务端 DELETE 路由有权限、来源校验与审计', () => {
  const route = read(ITEM_ROUTE)
  assert.match(route, /export async function DELETE/)
  assert.match(route, /requireAdmin\('redemption_code_manage'\)/)
  assert.match(route, /rejectInvalidRequestOrigin\(_request\)/)
  assert.match(route, /deleteOrArchiveRedemptionCampaign\(guard\.user\.id, campaignId\)/)
  const audit = read(AUDIT)
  assert.match(audit, /REDEMPTION_CAMPAIGN_DELETE/)
  assert.match(audit, /REDEMPTION_CAMPAIGN_ARCHIVED/)
})

test('V1.2 既有功能保护：一码一次/一用户一活动一次/快照/通知仍在', () => {
  const service = read(SERVICE)
  assert.match(service, /where: \{ id: record\.id, status: 'UNUSED' \}/)
  assert.match(service, /if \(claimed\.count !== 1\)/)
  const schema = read(SCHEMA)
  assert.match(schema, /@@unique\(\[campaignId, userId\]\)/)
  assert.match(schema, /rewardSnapshot\s+Json/)
  assert.match(service, /notifyRedemptionSuccess/)
  assert.match(service, /idempotencyKey/)
})

test('V1.2 目标模块唯一性：不触碰 activities / material-redemptions 后台', () => {
  const component = read(COMPONENT)
  assert.match(component, /\/api\/admin\/redemption-codes/)
  assert.doesNotMatch(component, /\/api\/admin\/activities/)
  assert.doesNotMatch(component, /\/api\/admin\/material-redemptions/)
})
