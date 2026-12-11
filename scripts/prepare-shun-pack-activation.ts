import { prisma } from '../lib/prisma'
import { DEFAULT_SHUN_PACK, isValidShunPackConfig } from '../lib/shun-pack-rules'

async function run() {
  if (process.env.SHUN_ITEMS_ENABLED !== 'true') throw new Error('LEGACY_DISABLED')
  const expected = ['20261210185000_add_shun_item_pack_purchase', '20261210204000_add_shun_exclusive_challenge']
  const [migrations, triggers] = await Promise.all([
    prisma.$queryRaw<Array<{ name: string }>>`
      SELECT migration_name AS name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
        AND migration_name IN ('20261210185000_add_shun_item_pack_purchase','20261210204000_add_shun_exclusive_challenge')`,
    prisma.$queryRaw<Array<{ name: string }>>`
      SELECT TRIGGER_NAME AS name FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()
        AND EVENT_OBJECT_TABLE = 'User' AND ACTION_TIMING = 'BEFORE'
        AND TRIGGER_NAME IN ('User_guard_shun_headroom_update','User_guard_shun_headroom_insert')`,
  ])
  if (!expected.every(name => migrations.some(row => row.name === name)) || triggers.length !== 2) throw new Error('SCHEMA_UNVERIFIED')
  await prisma.$transaction(async tx => {
    const packKey = 'shun-item-pack-v1'
    const [row, items, game] = await Promise.all([
      tx.siteSetting.findUnique({ where: { key: packKey }, select: { value: true } }),
      tx.shunItemConfigVersion.findFirst({ orderBy: { version: 'desc' }, select: { enabled: true } }),
      tx.shunMasterSettings.findUnique({ where: { id: 1 }, select: { config: true } }),
    ])
    if (!items?.enabled || !game?.config || typeof game.config !== 'object' || !('enabled' in game.config) || game.config.enabled !== true) {
      throw new Error('LEGACY_CONFIG_DISABLED')
    }
    if (row) {
      const config: unknown = JSON.parse(row.value)
      if (!isValidShunPackConfig(config) || !config.enabled) throw new Error('EXISTING_CONFIG_NOT_ON_SALE')
      return
    }
    await tx.siteSetting.create({ data: {
      key: packKey, group: 'shun', label: '顺手随机道具包', value: JSON.stringify({ ...DEFAULT_SHUN_PACK, enabled: true }),
    } })
  })
  console.log('SHUN_PACK_DATABASE_GUARDS=VERIFIED')
}

run().catch(() => { process.exitCode = 1 }).finally(() => prisma.$disconnect())
