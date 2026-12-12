import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { buildPublicMediaUrl } from '@/lib/media-url'
import { applyChristmasArtwork, christmasDecorationDraft, resolveOfficialChristmasRailArtwork } from '@/lib/site-decoration-christmas'
import {
  builtinDecorationAssets, decorationAssetIds, decorationAvailability, decorationPackId, decorationRevision,
  defaultDecorationPreference, parseDecorationPack, parseDecorationPreference, resolveDecorationPack,
  toPublicDecorationPack, uploadedDecorationAssetId,
  type DecorationAdminSnapshot, type DecorationAsset, type DecorationPack, type DecorationPreference,
  type DecorationPreferenceInput, type DecorationRuntime, type DecorationSnapshot,
} from '@/lib/site-decoration'

const GROUP = 'site-decoration'
const ASSET_GROUP = 'site-decoration-assets'
const RUNTIME_KEY = 'site.decoration.runtime'
const PACK_PREFIX = 'site.decoration.pack.'
const ASSET_PREFIX = 'site.decoration.asset.'
const PACK_CAP = 40
const ASSET_CAP = 240
const SITEWIDE_READ_TTL_MS = 1_500
let sitewideGeneration = 0
let sitewideCache: { snapshot:DecorationSnapshot; expiresAt:number } | null = null
let sitewidePending: Promise<DecorationSnapshot> | null = null

function invalidateSitewideDecoration() {
  sitewideGeneration++
  sitewideCache = null
  sitewidePending = null
}

const fallbackRuntime: DecorationRuntime = { defaultPackId: null, revision: 0 }
const fromJson = (value: string | undefined): unknown => {
  try { return value ? JSON.parse(value) : null } catch { return null }
}

export class DecorationError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}
type Db = Prisma.TransactionClient | typeof prisma

function readRuntime(value?: string): DecorationRuntime {
  const parsed = fromJson(value) as Partial<DecorationRuntime> | null
  if (!parsed || !decorationRevision(parsed.revision) ||
    !(parsed.defaultPackId === null || decorationPackId(parsed.defaultPackId))) return fallbackRuntime
  return { defaultPackId: parsed.defaultPackId, revision: parsed.revision }
}

async function listPacks(db: Db): Promise<DecorationPack[]> {
  const rows = await db.siteSetting.findMany({
    where: { group: GROUP, key: { startsWith: PACK_PREFIX } },
    select: { key: true, value: true }, take: PACK_CAP, orderBy: { key: 'asc' },
  })
  return rows.flatMap((row) => {
    const pack = parseDecorationPack(fromJson(row.value))
    return pack && row.key === PACK_PREFIX + pack.id ? [pack] : []
  })
}

export const decorationAssetKey = (id: string) => 'site/decoration/' + id + '.webp'

async function listAssets(db: Db, ids?: Set<string>): Promise<DecorationAsset[]> {
  const builtin = Object.entries(builtinDecorationAssets).flatMap(([id, url]) =>
    !ids || ids.has(id) ? [{ id, url }] : [])
  if (ids && ![...ids].some(uploadedDecorationAssetId)) return builtin
  const uploads = await db.siteSetting.findMany({
    where: { group: ASSET_GROUP, ...(ids ? { key: { in: [...ids].filter(uploadedDecorationAssetId).map((id) => ASSET_PREFIX + id) } } : {}) },
    take: ASSET_CAP, orderBy: { createdAt: 'desc' }, select: { key: true, value: true },
  })
  return [...builtin, ...uploads.flatMap(({ key, value }) => {
    const id = key.slice(ASSET_PREFIX.length)
    const data = fromJson(value) as { width?: number; height?: number } | null
    if (!key.startsWith(ASSET_PREFIX) || !uploadedDecorationAssetId(id) ||
      !Number.isInteger(data?.width) || !Number.isInteger(data?.height)) return []
    return [{ id, url: buildPublicMediaUrl(decorationAssetKey(id)), width: data!.width, height: data!.height }]
  })]
}

export async function registerDecorationAsset(adminId: string, id: string, width: number, height: number): Promise<DecorationAsset> {
  if (!uploadedDecorationAssetId(id) || !Number.isInteger(width) || !Number.isInteger(height) ||
    width < 1 || height < 1 || width > 1600 || height > 1600) throw new DecorationError('素材尺寸无效', 400)
  await withDecorationWriter(async (tx) => {
    if (await tx.siteSetting.count({ where: { group: ASSET_GROUP } }) >= ASSET_CAP) throw new DecorationError('已达到素材数量上限', 409)
    await tx.siteSetting.create({ data: {
      key: ASSET_PREFIX + id, group: ASSET_GROUP, valueType: 'JSON',
      value: JSON.stringify({ width, height }), label: '站点装扮官方素材',
    } })
    await audit(tx, adminId, 'upload_asset', { id, width, height })
  })
  return { id, width, height, url: buildPublicMediaUrl(decorationAssetKey(id)) }
}

export async function readDecorationAdmin(): Promise<DecorationAdminSnapshot> {
  return prisma.$transaction(async (db) => {
    const [packs, runtime, assets] = await Promise.all([
      listPacks(db), db.siteSetting.findUnique({ where: { key: RUNTIME_KEY }, select: { value: true } }), listAssets(db),
    ])
    return { packs: packs.filter((pack) => pack.status !== 'DELETED'), runtime: readRuntime(runtime?.value), assets }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
}

async function ensureRuntimeRow() {
  const existing = await prisma.siteSetting.findUnique({ where: { key: RUNTIME_KEY }, select: { id: true } })
  if (existing) return
  // Initialize the empty sentinel in autocommit. Holding its duplicate-key insert locks
  // across SELECT FOR UPDATE and edits caused an InnoDB deadlock on the first concurrent saves.
  await prisma.$executeRaw`INSERT INTO SiteSetting (id, \`key\`, value, valueType, \`group\`, label, createdAt, updatedAt)
    VALUES (${randomUUID()}, ${RUNTIME_KEY}, ${JSON.stringify(fallbackRuntime)}, 'JSON', ${GROUP}, '站点装扮默认主题', NOW(3), NOW(3))
    ON DUPLICATE KEY UPDATE updatedAt = updatedAt`
}

function isRetryableDecorationLockFailure(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === 'P2034') return true
  const mysqlCode = String(error.meta?.code ?? '')
  return error.code === 'P2010' && (mysqlCode === '1213' || mysqlCode === '40001')
}

async function withDecorationWriter<T>(write: (tx: Prisma.TransactionClient, runtime: DecorationRuntime) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      await ensureRuntimeRow()
      return await prisma.$transaction(async (tx) => {
        // Single lock order for admin and asset writes. CAS reads and audit stay in this transaction.
        const rows = await tx.$queryRaw<Array<{ value: string }>>`SELECT value FROM SiteSetting WHERE \`key\` = ${RUNTIME_KEY} FOR UPDATE`
        if (rows.length !== 1) throw new DecorationError('装扮配置暂不可用，请重试', 503)
        return write(tx, readRuntime(rows[0].value))
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
    } catch (error) {
      if (attempt >= 2 || !isRetryableDecorationLockFailure(error)) throw error
      // Retry only a failed/rolled-back write, never a timeout or validation/concurrency response.
      await delay(10 * (attempt + 1))
    }
  }
}

async function audit(db: Prisma.TransactionClient, adminId: string, action: string, detail: Prisma.InputJsonObject) {
  await db.adminActionLog.create({ data: { adminId, targetUserId: adminId, action: 'site_decoration_' + action, detail } })
}

export type DecorationAdminAction =
  | { action: 'SAVE'; pack: DecorationPack; revision: number }
  | { action: 'COPY' | 'PUBLISH' | 'UNLIST' | 'DELETE' | 'APPLY_CHRISTMAS_ART'; id: string; revision: number }
  | { action: 'SET_DEFAULT'; id: string | null; revision: number }
  | { action: 'ENABLE_OFFICIAL_CHRISTMAS'; revision: number }

async function assertRegisteredAssets(tx: Prisma.TransactionClient, pack: DecorationPack) {
  const ids = new Set(decorationAssetIds(pack))
  const assets = await listAssets(tx, ids)
  if (assets.length !== ids.size) throw new DecorationError('装扮包含未登记的素材', 400)
}

export async function changeDecorationAdmin(adminId: string, operation: DecorationAdminAction) {
  const changedId = await withDecorationWriter(async (db, runtime) => {
    const saveRuntime = async (defaultPackId: string | null) => {
      const next = { defaultPackId, revision: runtime.revision + 1 }
      await db.siteSetting.update({ where: { key: RUNTIME_KEY }, data: { value: JSON.stringify(next) } })
    }
    if (operation.action === 'ENABLE_OFFICIAL_CHRISTMAS') {
      if (runtime.revision !== operation.revision) throw new DecorationError('全站装扮已更改，请刷新重试', 409)
      const id = 'merry-christmas'
      const row = await db.siteSetting.findUnique({ where: { key: PACK_PREFIX + id } })
      const saved = parseDecorationPack(fromJson(row?.value))
      if (row && (!saved || saved.id !== id || saved.status === 'DELETED')) throw new DecorationError('官方主题不可用，请检查高级设置', 409)
      if (saved && saved.eligibility.type !== 'PUBLIC') throw new DecorationError('仅公开装扮可全站发布', 400)
      if (saved && Date.parse(saved.endsAt) <= Date.now()) throw new DecorationError('原有排期已结束，请在高级设置更新日期', 409)
      if (!saved && await db.siteSetting.count({ where:{group:GROUP,key:{startsWith:PACK_PREFIX}} }) >= PACK_CAP)
        throw new DecorationError('已达到装扮保留上限', 409)
      if (!saved || saved.status !== 'PUBLISHED') {
        const published = parseDecorationPack({ ...(saved ?? christmasDecorationDraft()), status:'PUBLISHED', revision:(saved?.revision??0)+1 })
        if (!published) throw new DecorationError('官方主题配置不完整', 400)
        await assertRegisteredAssets(db, published)
        const value = JSON.stringify(published)
        if (saved) await db.siteSetting.update({ where:{key:PACK_PREFIX+id}, data:{value} })
        else await db.siteSetting.create({data:{key:PACK_PREFIX+id,group:GROUP,value,valueType:'JSON',label:'官方圣诞主题'}})
      }
      await saveRuntime(id)
      await audit(db, adminId, 'enable_official_christmas', { id, previousId:runtime.defaultPackId })
      return id
    }
    if (operation.action === 'SET_DEFAULT') {
      if (runtime.revision !== operation.revision) throw new DecorationError('默认设置已更新，请刷新重试', 409)
      if (operation.id) {
        const row = await db.siteSetting.findUnique({ where: { key: PACK_PREFIX + operation.id } })
        const pack = parseDecorationPack(fromJson(row?.value))
        if (pack?.status !== 'PUBLISHED') throw new DecorationError('请先上架该装扮', 400)
        if (pack.eligibility.type !== 'PUBLIC') throw new DecorationError('只有公开装扮可以设为全站装扮', 400)
      }
      await saveRuntime(operation.id)
      await audit(db, adminId, 'set_default', { id: operation.id, previousId: runtime.defaultPackId })
      return operation.id
    }

    const id = operation.action === 'SAVE' ? operation.pack.id : operation.id
    const row = await db.siteSetting.findUnique({ where: { key: PACK_PREFIX + id } })
    const current = parseDecorationPack(fromJson(row?.value))
    if (row && (!current || current.status === 'DELETED')) throw new DecorationError('装扮不存在或已删除', 404)
    if (!current && operation.action !== 'SAVE') throw new DecorationError('装扮不存在', 404)
    if ((current?.revision ?? 0) !== operation.revision) throw new DecorationError('装扮已被其他管理员更新，请刷新重试', 409)
    const create = !current || operation.action === 'COPY'
    if (create && await db.siteSetting.count({ where: { group: GROUP, key: { startsWith: PACK_PREFIX } } }) >= PACK_CAP)
      throw new DecorationError('已达到装扮保留上限', 409)

    let proposal: DecorationPack
    if (operation.action === 'SAVE') {
      proposal = { ...operation.pack, status: current?.status ?? 'DRAFT', revision: (current?.revision ?? 0) + 1 }
    } else {
      const pack = current!
      if (operation.action === 'APPLY_CHRISTMAS_ART') {
        if (pack.id !== 'merry-christmas') throw new DecorationError('只能升级官方圣诞主题', 400)
        proposal = { ...applyChristmasArtwork(pack), revision: pack.revision + 1 }
      } else if (operation.action === 'COPY') {
        proposal = { ...pack, id: 'pack-' + randomUUID(), status: 'DRAFT', name: pack.name.slice(0, 58) + '（副本）', revision: 1 }
      } else {
        const status = ({ PUBLISH: 'PUBLISHED', UNLIST: 'UNLISTED', DELETE: 'DELETED' } as const)[operation.action]
        proposal = { ...pack, status, revision: pack.revision + 1 }
      }
    }
    const safe = parseDecorationPack(proposal)
    if (!safe) throw new DecorationError('装扮配置不完整或超过安全范围', 400)
    if (runtime.defaultPackId === safe.id && safe.status === 'PUBLISHED' && safe.eligibility.type !== 'PUBLIC')
      throw new DecorationError('请先关闭这款全站装扮，再修改使用范围', 409)
    if (safe.status !== 'DELETED') await assertRegisteredAssets(db, safe)
    const value = JSON.stringify(safe)
    if (Buffer.byteLength(value) > 48_000) throw new DecorationError('装扮配置过大', 400)
    if (create) {
      await db.siteSetting.create({ data: {
        key: PACK_PREFIX + safe.id, group: GROUP, value, valueType: 'JSON', label: '站点主题装扮',
      } })
    } else {
      await db.siteSetting.update({ where: { key: PACK_PREFIX + safe.id }, data: { value } })
    }
    if (runtime.defaultPackId === safe.id) await saveRuntime(safe.status === 'PUBLISHED' ? safe.id : null)
    await audit(db, adminId, operation.action.toLowerCase(), { id: safe.id, revision: safe.revision, status: safe.status })
    return safe.id
  })
  invalidateSitewideDecoration()
  return changedId
}

async function eligiblePacks(db: Db, packs: DecorationPack[], now: string, userId?: string): Promise<Set<string>> {
  const activityIds = new Set<string>(), badgeIds = new Set<string>()
  if (userId) for (const { eligibility: rule } of packs) {
    if (rule.type === 'ACTIVITY') activityIds.add(rule.activityId)
    if (rule.type === 'CONDITIONS') for (const condition of rule.conditions) {
      (condition.type === 'ACTIVITY' ? activityIds : badgeIds).add(condition.id)
    }
  }
  const [activities, badges] = await Promise.all([
    userId && activityIds.size ? db.activityRegistration.findMany({
      where: { userId, activityId: { in: [...activityIds] }, status: 'ACTIVE' }, select: { activityId: true },
    }) : [],
    userId && badgeIds.size ? db.userBadge.findMany({
      where: { userId, badgeId: { in: [...badgeIds] }, status: 'ACTIVE',
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date(now) } }] }, select: { badgeId: true },
    }) : [],
  ])
  const registered = new Set(activities.map((r) => r.activityId)), earned = new Set(badges.map((r) => r.badgeId))
  return new Set(packs.filter(({ eligibility: rule }) => {
    if (rule.type === 'PUBLIC') return true
    if (!userId) return false
    if (rule.type === 'ACTIVITY') return registered.has(rule.activityId)
    if (rule.type === 'ALLOWLIST') return rule.userIds.includes(userId)
    const match = ({ type, id }: typeof rule.conditions[number]) => type === 'ACTIVITY' ? registered.has(id) : earned.has(id)
    return rule.mode === 'ALL' ? rule.conditions.every(match) : rule.conditions.some(match)
  }).map((pack) => pack.id))
}

export async function readSiteDecorationControls(userId: string): Promise<DecorationPreference> {
  const row = await prisma.userDisplayPreference.findUnique({ where: { userId }, select: { decoration: true } })
  return parseDecorationPreference(row?.decoration) ?? defaultDecorationPreference
}

/** One public sitewide selection; no viewer preference or restricted pack is read. */
async function fetchSitewideDecoration(now: string): Promise<DecorationSnapshot> {
  const empty: DecorationSnapshot = {
    preference: defaultDecorationPreference, activePack: null, availablePacks: [], assets: [], nextBoundaryAt: null,
  }
  // One bounded query captures runtime selection and the selected row consistently.
  const rows = await prisma.$queryRaw<Array<{ packValue: string; runtimeValue: string }>>`
    SELECT p.value AS packValue, r.value AS runtimeValue
    FROM SiteSetting r
    JOIN SiteSetting p ON p.\`key\` = CONCAT(${PACK_PREFIX}, JSON_UNQUOTE(JSON_EXTRACT(
      IF(JSON_VALID(r.value), r.value, '{}'), '$.defaultPackId')))
    WHERE r.\`key\` = ${RUNTIME_KEY} AND p.\`group\` = ${GROUP}
    LIMIT 1
  `
  const pack = parseDecorationPack(fromJson(rows[0]?.packValue))
  if (!pack || readRuntime(rows[0].runtimeValue).defaultPackId !== pack.id || pack.eligibility.type !== 'PUBLIC') return empty
  const state = decorationAvailability(pack, now)
  if (state === 'SCHEDULED') return { ...empty, nextBoundaryAt: pack.startsAt }
  if (state !== 'ACTIVE') return empty
  const rendered = resolveOfficialChristmasRailArtwork(pack)
  return { ...empty, activePack: toPublicDecorationPack(rendered),
    assets: await listAssets(prisma, new Set(decorationAssetIds(rendered))), nextBoundaryAt: rendered.endsAt }
}

export async function readSitewideDecoration(at?: string): Promise<DecorationSnapshot> {
  if (at) return fetchSitewideDecoration(at)
  const now = Date.now()
  if (sitewideCache && sitewideCache.expiresAt > now) return sitewideCache.snapshot
  if (sitewidePending) return sitewidePending
  const generation = sitewideGeneration
  const request = fetchSitewideDecoration(new Date(now).toISOString()).then(snapshot => {
    if (generation === sitewideGeneration) {
      const boundaryAt = snapshot.nextBoundaryAt ? Date.parse(snapshot.nextBoundaryAt) : Infinity
      sitewideCache = { snapshot, expiresAt: Math.min(now + SITEWIDE_READ_TTL_MS, boundaryAt) }
    }
    return snapshot
  }).finally(() => {
    if (sitewidePending === request) sitewidePending = null
  })
  sitewidePending = request
  return request
}

export async function readDecorationSnapshot(userId?: string): Promise<DecorationSnapshot> {
  const now = new Date().toISOString()
  const [packs, runtimeRow, pref] = await Promise.all([
    listPacks(prisma), prisma.siteSetting.findUnique({ where: { key: RUNTIME_KEY }, select: { value: true } }),
    userId ? prisma.userDisplayPreference.findUnique({ where: { userId }, select: { decoration: true } }) : null,
  ])
  const preference = parseDecorationPreference(pref?.decoration) ?? defaultDecorationPreference
  const published = packs.filter((pack) => pack.status === 'PUBLISHED')
  const eligibleIds = await eligiblePacks(prisma, published, now, userId)
  const active = resolveDecorationPack({ packs: published, defaultPackId: readRuntime(runtimeRow?.value).defaultPackId, preference, eligibleIds, now })
  const available = published.filter((pack) => eligibleIds.has(pack.id) && decorationAvailability(pack, now) === 'ACTIVE')
  const nextBoundaryAt = published.flatMap((pack) => eligibleIds.has(pack.id) ? [pack.startsAt, pack.endsAt] : [])
    .filter((iso) => iso > now).sort()[0] ?? null
  const ids = new Set([...available, ...(active ? [active] : [])].flatMap(decorationAssetIds))
  return {
    preference, activePack: active ? toPublicDecorationPack(active) : null, availablePacks: available.map(toPublicDecorationPack),
    assets: await listAssets(prisma, ids), nextBoundaryAt,
  }
}

export async function saveDecorationPreference(userId: string, input: DecorationPreferenceInput): Promise<DecorationSnapshot> {
  await prisma.$transaction(async (tx) => {
    const now = new Date().toISOString()
    const row = await tx.userDisplayPreference.findUnique({ where: { userId }, select: { decoration: true } })
    const current = parseDecorationPreference(row?.decoration) ?? defaultDecorationPreference
    const previous = current.mode === 'PACK'
      ? { mode: 'PACK' as const, packId: current.packId, selectedAt: current.selectedAt }
      : { mode: current.mode }
    let next: DecorationPreference
    if (input.mode === 'PACK') {
      if (current.mode === 'PACK' && current.packId === input.packId) {
        next = { ...current, ...input }
      } else {
        const stored = await tx.siteSetting.findUnique({ where: { key: PACK_PREFIX + input.packId } })
        const pack = parseDecorationPack(fromJson(stored?.value))
        if (!pack || decorationAvailability(pack, now) !== 'ACTIVE' ||
          !(await eligiblePacks(tx, [pack], now, userId)).has(pack.id)) throw new DecorationError('该装扮暂不可用', 403)
        next = { ...input, selectedAt: now, previous }
      }
    } else {
      next = input
    }
    const decoration = next as Prisma.InputJsonObject
    await tx.userDisplayPreference.upsert({ where: { userId }, create: { userId, decoration }, update: { decoration } })
  })
  return readDecorationSnapshot(userId)
}
