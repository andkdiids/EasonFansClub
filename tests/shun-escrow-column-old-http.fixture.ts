import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { authCookieName, createSessionToken } from '../lib/auth'
import { prisma } from '../lib/prisma'
import { setShunEnabled, updateShunConfig } from '../lib/shun-master'
import { defaultShunConfig } from '../lib/shun-master-rules'

async function main() {
  const url = new URL(process.env.DATABASE_URL || '')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.port, '13306')
  assert.equal(url.pathname, '/ecfc_phase_a_old_http')
  assert.equal(process.env.GITHUB_ACTIONS, 'true')
  assert.equal(Prisma.dmmf.datamodel.models.find(model => model.name === 'User')?.fields
    .some(field => field.name === 'shunEscrowHeadroom'), false, 'the running fixture must use the old generated client')

  const create = (points: number) => {
    const id = 'phase-a-http-' + randomUUID()
    return prisma.user.create({ data: {
      id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'fixture', points,
      Profile: { create: { displayName: id } },
    } })
  }
  const [actor, victim] = [await create(71), await create(63)]
  await Promise.all([create(0), create(0), create(0)])
  await prisma.user.updateMany({ where: { id: { notIn: [actor.id, victim.id] } }, data: { points: 0 } })
  // The synthetic schema applies structural DDL only, not the original seed.
  await prisma.shunMasterSettings.upsert({
    where: { id: 1 }, create: { id: 1, config: { ...defaultShunConfig } }, update: {},
  })
  await updateShunConfig(actor.id, { ...defaultShunConfig, enabled: false, openHoursEnabled: false, bonusChance: 0 })
  await setShunEnabled(actor.id, true)
  const origin = 'http://127.0.0.1:3126'
  const endpoint = origin + '/api/shun-master/'
  const cookie = authCookieName + '=' + await createSessionToken(actor)
  const headers = { Cookie: cookie, Origin: origin }
  const getStatus = () => fetch(endpoint + 'status', { headers, signal: AbortSignal.timeout(15_000) })
  assert.equal((await fetch(endpoint + 'status', { signal: AbortSignal.timeout(15_000) })).status, 401)
  const before = await getStatus()
  assert.equal(before.status, 200)
  assert.equal((await before.json()).balance, 71)
  const attempt = await fetch(endpoint + 'attempt', {
    headers: { ...headers, 'Content-Type': 'application/json' },
    method: 'POST', body: JSON.stringify({ requestId: randomUUID() }), signal: AbortSignal.timeout(20_000),
  })
  assert.equal(attempt.status, 200, `ordinary authenticated take returned ${attempt.status}`)
  const outcome = await attempt.json()
  assert.equal(typeof outcome.id, 'string')
  const round = await prisma.shunMasterRound.findUniqueOrThrow({ where: { id: outcome.id } })
  assert.equal(round.actorId, actor.id)
  assert.equal(round.victimId, victim.id)
  assert.ok(round.amount > 0 && round.amount <= 7)
  const after = await getStatus()
  assert.equal(after.status, 200)
  assert.equal((await after.json()).balance, 71 + round.amount)
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: victim.id } })).points, 63 - round.amount)
  assert.equal(await prisma.pointLog.count({
    where: { userId: { in: [actor.id, victim.id] }, action: 'SHUN_STEAL' },
  }), 2)
  console.log('OLD_AUTH_HTTP_AND_BALANCE=PASS')
}

void main().catch(error => {
  console.error(error)
  process.exitCode = 1
}).finally(() => prisma.$disconnect())
