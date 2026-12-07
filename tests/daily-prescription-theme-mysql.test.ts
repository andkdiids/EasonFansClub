import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

const databaseUrl = process.env.PRESCRIPTION_THEME_DATABASE_URL || ''
const skip = !databaseUrl
const migrationSql = readFileSync('prisma/migrations/20261203150000_add_daily_prescription_theme/migration.sql', 'utf8')

test('款式偏好：默认 CLASSIC、按用户唯一、更新保留单行、删除用户级联清理', { skip }, async () => {
  const prisma = new PrismaClient({ datasourceUrl: databaseUrl })
  const suffix = Date.now().toString(36)
  try {
    // 迁移 SQL 只需执行一次；重复执行视为已应用。
    try {
      for (const statement of migrationSql.split(';').map((part) => part.trim()).filter(Boolean)) {
        await prisma.$executeRawUnsafe(statement)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      assert.match(message, /already exists|Duplicate/i, `迁移重复执行应幂等：${message}`)
    }

    const userId = `rx-theme-${suffix}`
    const username = `rx_theme_${suffix}`
    await prisma.$executeRawUnsafe(
      'INSERT INTO `User` (`id`, `username`, `usernameNormalized`, `passwordHash`, `nickname`, `updatedAt`) VALUES (?, ?, ?, ?, ?, NOW(3))',
      userId,
      username,
      username,
      'x',
      '款式测试',
    )

    // 没有偏好行时，服务端读取必须回退标准版。
    process.env.DATABASE_URL = databaseUrl
    const server = await import('../lib/daily-prescription-theme-server')
    assert.equal(await server.getUserDailyPrescriptionTheme(userId), 'CLASSIC', '历史用户/新用户默认标准版')

    assert.equal(await server.saveUserDailyPrescriptionTheme(userId, 'CLINIC_MINIMAL'), 'CLINIC_MINIMAL')
    assert.equal(await server.getUserDailyPrescriptionTheme(userId), 'CLINIC_MINIMAL', '保存后立即生效')

    // 重复保存仍只有一行，不产生重复偏好记录。
    await server.saveUserDailyPrescriptionTheme(userId, 'CLASSIC')
    await server.saveUserDailyPrescriptionTheme(userId, 'CLINIC_MINIMAL')
    const rows = await prisma.$queryRawUnsafe<Array<{ total: bigint }>>(
      'SELECT COUNT(*) AS total FROM `UserDisplayPreference` WHERE `userId` = ?',
      userId,
    )
    assert.equal(Number(rows[0].total), 1, '偏好表按用户唯一')
    assert.equal(await server.getUserDailyPrescriptionTheme(userId), 'CLINIC_MINIMAL')

    const columns = await prisma.$queryRawUnsafe<Array<{ Column_Name: string; Column_Default: string | null }>>(
      "SELECT COLUMN_NAME AS Column_Name, COLUMN_DEFAULT AS Column_Default FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'UserDisplayPreference'",
    )
    const themeColumn = columns.find((column) => column.Column_Name === 'dailyPrescriptionTheme')
    assert.ok(themeColumn, '存在款式列')
    assert.match(String(themeColumn?.Column_Default), /CLASSIC/, '数据库默认值为 CLASSIC')

    // 删除用户级联清理偏好，不留下孤儿行。
    await prisma.$executeRawUnsafe('DELETE FROM `User` WHERE `id` = ?', userId)
    const remaining = await prisma.$queryRawUnsafe<Array<{ total: bigint }>>(
      'SELECT COUNT(*) AS total FROM `UserDisplayPreference` WHERE `userId` = ?',
      userId,
    )
    assert.equal(Number(remaining[0].total), 0, '删除用户级联清理偏好')

    // 迁移脚本只新增偏好表，不包含任何处方/奖励表操作。
    assert.doesNotMatch(migrationSql, /EntertainmentDailyDraw|PointLog|DROP TABLE|DELETE FROM/)
  } finally {
    await prisma.$disconnect()
  }
})
