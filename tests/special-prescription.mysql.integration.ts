import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

const url = process.env.SPECIAL_PRESCRIPTION_TEST_DATABASE_URL
const isolated = Boolean(url && new URL(url).hostname === '127.0.0.1' && new URL(url).pathname === '/ecfc_special_prescription_qa')

test('real MySQL: Beijing midnight, stable single/pool IDs, original fee range, first-claim admin race and real ledger', { skip: !isolated, timeout: 90_000 }, async () => {
  process.env.DATABASE_URL = url!
  process.env.DAILY_PRESCRIPTION_SPECIAL_V2 = '1'
  const db = new PrismaClient({ datasources: { db: { url } } })
  const { prisma } = await import('../lib/prisma')
  const { issueEntertainmentDailyDraw } = await import('../lib/entertainment')
  const { saveSpecialPrescription, deleteSpecialPrescription } = await import('../lib/special-prescription')
  const label = 'rx-synth-' + randomUUID().slice(0, 10)
  const users = [label + '-a', label + '-b', label + '-c']
  const days = ['2089-12-24', '2089-12-25', '2089-12-26', '2089-12-27', '2089-12-28']
  const asOf = new Date('2089-12-23T05:00:00Z')
  const at = (day: string) => new Date(day + 'T00:00:00+08:00')
  const songs = [label + '-original', label + '-live']
  const albumId = label + '-album'
  const dates = { in: days }
  try {
    await db.user.createMany({ data: users.map((id) => ({ id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'synthetic-only' })) })
    await db.musicAlbum.create({ data: { id: albumId, name: label, releaseYear: 2089, status: 'PUBLISHED', artist: 'Synthetic' } })
    await db.musicSong.createMany({ data: songs.map((id, i) => ({ id, albumId, title: id, trackNumber: i + 1, releaseYear: 2089, lyrics: 'Test lyric', concertVersion: i ? 'Test live' : null })) })
    const config = (dateKey: string) => ({ dateKey, name: label, enabled: true, songMode: 'SINGLE', songIds: [songs[0]], feeMode: 'FIXED', minimum: 74 })
    await saveSpecialPrescription(config(days[1]), users[0], 0, asOf)
    await saveSpecialPrescription({ ...config(days[2]), songMode: 'POOL', songIds: songs, feeMode: 'RANGE', minimum: 27, maximum: 187 }, users[0], 0, asOf)
    await saveSpecialPrescription(config(days[4]), users[0], 0, asOf)
    await assert.rejects(saveSpecialPrescription(config(days[4]), users[0], 0, asOf), /REVISION_CONFLICT/)
    await deleteSpecialPrescription(days[4], 1, asOf)
    const ordinary = await issueEntertainmentDailyDraw(users[0], new Date(at(days[1]).getTime() - 1))
    assert.equal(ordinary.draw.dateKey, days[0])
    assert.ok(ordinary.draw.points >= 7 && ordinary.draw.points <= 27)
    await assert.rejects(saveSpecialPrescription(config(days[0]), users[0], 0, at(days[0])), /DAY_ALREADY_CLAIMED/)
    const pair = await Promise.all([1, 2].map(() => issueEntertainmentDailyDraw(users[0], at(days[1]))))
    assert.equal(pair.filter(({ created }) => created).length, 1)
    assert.equal(pair[0].draw.id, pair[1].draw.id)
    for (const result of pair) {
      assert.equal(result.draw.points, 74)
      assert.equal(result.draw.lyric?.songTitle, songs[0])
    }
    await assert.rejects(saveSpecialPrescription({ ...config(days[1]), enabled: false }, users[0], 1, at(days[1])), /DAY_ALREADY_CLAIMED/)
    const pool = await issueEntertainmentDailyDraw(users[0], at(days[2]))
    assert.ok(pool.draw.points >= 27 && pool.draw.points <= 187)
    assert.ok(songs.includes(pool.draw.lyric!.songTitle))
    const race = await Promise.allSettled([
      saveSpecialPrescription(config(days[3]), users[0], 0, at(days[3])),
      issueEntertainmentDailyDraw(users[1], at(days[3])),
    ])
    assert.equal(race[1].status, 'fulfilled')
    const draws = await db.entertainmentDailyDraw.findMany({ where: { userId: { in: users }, dateKey: dates }, include: { PointLog: true } })
    assert.equal(draws.length, 4)
    for (const draw of draws) {
      assert.equal(draw.PointLog?.points, draw.points)
      assert.equal(draw.PointLog?.businessKey, 'entertainment-draw:' + draw.id)
    }
    const [single, selected, raced] = [1, 2, 3].map(i => draws.find(row => row.dateKey === days[i])!)
    assert.equal(single.specialRevision, 1)
    assert.equal(single.specialSongId, songs[0])
    assert.equal(single.specialFeeMode, 'FIXED')
    assert.ok(songs.includes(selected.specialSongId!))
    assert.equal(raced.specialRevision, race[0].status === 'fulfilled' ? 1 : null)
    assert.ok((await db.specialPrescriptionDay.findUnique({ where: { dateKey: days[3] } }))?.lockedAt)
  } finally {
    await db.pointLog.deleteMany({ where: { userId: { in: users } } })
    await db.user.deleteMany({ where: { id: { in: users } } })
    await db.specialPrescriptionDay.deleteMany({ where: { dateKey: dates } })
    await db.musicAlbum.deleteMany({ where: { id: albumId } })
    await Promise.all([db.$disconnect(), prisma.$disconnect()])
  }
})
