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
  const { saveSpecialPrescription, deleteSpecialPrescription, getConfiguredSongCandidates, resolveConfiguredSong } = await import('../lib/special-prescription')
  const label = 'rx-synth-' + randomUUID().slice(0, 10)
  const users = [label + '-a', label + '-b', label + '-c']
  const days = ['2089-12-24', '2089-12-25', '2089-12-26', '2089-12-27', '2089-12-28','2089-12-29']
  const asOf = new Date('2089-12-23T05:00:00Z')
  const at = (day: string) => new Date(day + 'T00:00:00+08:00')
  const songs = [label + '-original', label + '-live']
  const albumId = label + '-album'
  const excerpts = ['Choice one', 'Choice two', 'Live choice one', 'Live choice two']
  const duplicateTrack = label + '-duplicate'
  const secondAlbum = label + '-album-version'
  const dates = { in: days }
  try {
    await db.user.createMany({ data: users.map((id) => ({ id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'synthetic-only' })) })
    await db.musicAlbum.create({ data: { id: albumId, name: label, releaseYear: 2089, status: 'PUBLISHED', artist: 'Synthetic' } })
    await db.musicSong.createMany({ data: songs.map((id, i) => ({ id, albumId, title: id, trackNumber: i + 1, releaseYear: 2089, lyrics: 'Test lyric', concertVersion: i ? 'Test live' : null })) })
    await db.lyricPrescription.createMany({ data: [
      ...excerpts.map((text, i) => ({ text, songTitle: songs[i < 2 ? 0 : 1], albumTitle: label, createdAt: new Date(i * 1000) })),
      { text: 'Disabled', songTitle: songs[0], albumTitle: label, enabled: false },
      { text: 'Wrong album', songTitle: songs[0], albumTitle: label + ' other' },
    ] })
    for (const i of [0, 1]) {
      const identified = await getConfiguredSongCandidates(db, songs[i])
      assert.equal(identified.source, 'CONFIGURED')
      assert.deepEqual(identified.excerpts, excerpts.slice(i * 2, i * 2 + 2))
      for (const index of [0, 1]) {
        assert.equal((await resolveConfiguredSong(db, songs[i], (limit) => {
          assert.equal(limit, 2)
          return index
        })).text, excerpts[i * 2 + index])
      }
    }
    await db.musicAlbum.create({ data: { id: secondAlbum, name: label, releaseYear: 2090, status: 'PUBLISHED', artist: 'Synthetic' } })
    await db.musicSong.create({ data: { id: duplicateTrack, albumId: secondAlbum, title: songs[1], trackNumber: 3, releaseYear: 2089,
      concertVersion: 'Other live version', lyrics: '[ar:Synthetic]\n[00:08.10]Exact alternate version line' } })
    const ambiguous = await getConfiguredSongCandidates(db, duplicateTrack)
    assert.deepEqual([ambiguous.identityAmbiguous, ambiguous.source, ambiguous.excerpts], [true, 'TRACK_LYRIC', ['Exact alternate version line']])
    await db.musicSong.delete({ where: { id: duplicateTrack } })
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
      assert.ok(excerpts.slice(0, 2).includes(result.draw.lyric!.text))
      assert.equal(result.draw.lyric?.text, pair[0].draw.lyric?.text)
    }
    await assert.rejects(saveSpecialPrescription({ ...config(days[1]), enabled: false }, users[0], 1, at(days[1])), /DAY_ALREADY_CLAIMED/)
    const pool = await issueEntertainmentDailyDraw(users[0], at(days[2]))
    assert.ok(pool.draw.points >= 27 && pool.draw.points <= 187)
    assert.ok(songs.includes(pool.draw.lyric!.songTitle))
    const poolSongIndex = songs.indexOf(pool.draw.lyric!.songTitle)
    assert.ok(excerpts.slice(poolSongIndex * 2, poolSongIndex * 2 + 2).includes(pool.draw.lyric!.text))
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
    const failureDay = days[4]
    const failureConfig = await saveSpecialPrescription({ ...config(failureDay), songMode: 'POOL', songIds: songs, feeMode: 'RANGE', minimum: 27, maximum: 187 }, users[0], 0, asOf)
    await db.user.update({ where: { id: users[2] }, data: { points: 2_147_483_647 } })
    await assert.rejects(issueEntertainmentDailyDraw(users[2], at(failureDay)))
    const reserved = await db.specialPrescriptionReservation.findUniqueOrThrow({
      where: { userId_dateKey_revision: { userId: users[2], dateKey: failureDay, revision: failureConfig.revision } },
    })
    assert.ok(songs.includes(reserved.songId!))
    assert.ok(reserved.points >= 27 && reserved.points <= 187)
    assert.equal(await db.entertainmentDailyDraw.count({ where: { userId: users[2] } }), 0)
    assert.equal(await db.pointLog.count({ where: { userId: users[2] } }), 0)
    assert.equal((await db.specialPrescriptionDay.findUniqueOrThrow({ where: { dateKey: failureDay } })).lockedAt, null)
    await db.user.update({ where: { id: users[2] }, data: { points: 0 } })
    const recovered = await issueEntertainmentDailyDraw(users[2], at(failureDay))
    assert.equal(recovered.draw.points, reserved.points)
    assert.equal(recovered.draw.lyric?.text, reserved.lyricText)
    const receipt = await db.entertainmentDailyDraw.findUniqueOrThrow({ where: { id: recovered.draw.id }, include: { PointLog: true } })
    assert.equal(receipt.specialSongId, reserved.songId)
    assert.equal(receipt.PointLog?.points, reserved.points)

    const futureRevisionDay = days[5]
    await saveSpecialPrescription(config(futureRevisionDay), users[0], 0, asOf)
    await db.user.update({ where: { id: users[2] }, data: { points: 2_147_483_647 } })
    await assert.rejects(issueEntertainmentDailyDraw(users[2], at(futureRevisionDay)))
    await saveSpecialPrescription({ ...config(futureRevisionDay), songIds: [songs[1]], minimum: 89 }, users[0], 1, at(futureRevisionDay))
    await db.user.update({ where: { id: users[2] }, data: { points: reserved.points } })
    const updated = await issueEntertainmentDailyDraw(users[2], at(futureRevisionDay))
    const current = await db.entertainmentDailyDraw.findUniqueOrThrow({ where: { id: updated.draw.id }, include: { PointLog: true } })
    assert.equal(current.specialRevision, 2)
    assert.equal(current.specialSongId, songs[1])
    assert.equal(current.PointLog?.points, 89)
    assert.equal(await db.specialPrescriptionReservation.count({ where: { userId: users[2], dateKey: futureRevisionDay } }), 2)

    const { getSpecialPrescriptionStats, getSpecialPrescriptionDay } = await import('../lib/special-prescription-admin')
    const stat = await getSpecialPrescriptionStats(new URLSearchParams({ dateKey: days[2] }))
    assert.equal(stat.settled, 1)
    assert.equal(stat.totalAmount, pool.draw.points)
    assert.equal(stat.anomalies, 0)
    assert.equal(stat.draws[0].settled, true)
    assert.equal(stat.distribution.find(row => row.songId === selected.specialSongId)?.expectedRatio, .5)
    assert.deepEqual((await getSpecialPrescriptionDay(days[2])).unavailableIds, [])

    await db.user.update({ where: { id: users[0] }, data: { role: 'ADMIN',
      AdminPermission: { create: { permissionKey: 'entertainment_manage', enabled: true } } } })
    await db.user.update({ where: { id: users[1] }, data: { role: 'SUPER_ADMIN' } })
    const { notifySpecialPrescriptionUnavailableSongs } = await import('../lib/special-prescription-health')
    const before = await notifySpecialPrescriptionUnavailableSongs(at(days[1]))
    assert.equal(before.invalidDays, 0)
    await db.musicAlbum.update({ where: { id: albumId }, data: { status: 'DRAFT' } })
    const concurrentNotices = await Promise.all([1, 2].map(() => notifySpecialPrescriptionUnavailableSongs(at(days[1]))))
    assert.ok(concurrentNotices.reduce((n, result) => n + result.notified, 0) >= 4)
    assert.equal(await db.notification.count({ where: { recipientId: { in: users }, key: { in: [
      'special-prescription-assets:' + days[1] + ':1', 'special-prescription-assets:' + days[2] + ':1',
    ] } } }), 4)
    const notices = await db.notification.findMany({ where: { recipientId: { in: users }, key: 'special-prescription-assets:' + days[2] + ':1' }, select: { recipientId: true, content: true } })
    assert.deepEqual(new Set(notices.map((notice) => notice.recipientId)), new Set([users[0], users[1]]))
    assert.equal(notices.some((notice) => notice.content?.includes(songs[0])), false)
    assert.equal((await db.specialPrescriptionDay.findUniqueOrThrow({ where: { dateKey: days[2] } })).revision, 1)
    assert.equal((await db.entertainmentDailyDraw.findUniqueOrThrow({ where: { id: pool.draw.id } })).points, pool.draw.points)
    await assert.rejects(issueEntertainmentDailyDraw(users[1], at(days[2])), /SONG_NOT_AVAILABLE/)
    assert.equal(await db.entertainmentDailyDraw.count({ where: { dateKey: days[2], userId: users[1] } }), 0)

  } finally {
    await db.pointLog.deleteMany({ where: { userId: { in: users } } })
    await db.user.deleteMany({ where: { id: { in: users } } })
    await db.specialPrescriptionDay.deleteMany({ where: { dateKey: dates } })
    await db.lyricPrescription.deleteMany({ where: { songTitle: { in: songs } } })
    await db.musicAlbum.deleteMany({ where: { id: { in: [albumId, secondAlbum] } } })
    await Promise.all([db.$disconnect(), prisma.$disconnect()])
  }
})

test('real MySQL: direct lyric titles need no catalog or album; snapshot, title stats and lock are exact', { skip: !isolated, timeout: 45_000 }, async () => {
  process.env.DATABASE_URL = url!
  process.env.DAILY_PRESCRIPTION_SPECIAL_V2 = '1'
  const db = new PrismaClient({ datasources: { db: { url } } })
  const { prisma } = await import('../lib/prisma')
  const { saveSpecialPrescription } = await import('../lib/special-prescription')
  const { readSpecialLyricTitle, searchSpecialLyricTitles } = await import('../lib/special-prescription-lyric-library')
  const { getSpecialPrescriptionStats } = await import('../lib/special-prescription-admin')
  const { issueEntertainmentDailyDraw } = await import('../lib/entertainment')
  const label = 'rx-title-' + randomUUID().slice(0, 10)
  const users = [label + '-a', label + '-b', label + '-c']
  const date = '2091-12-25'
  const poolDate = '2091-12-26'
  const dates = [date, poolDate]
  const day = new Date(date + 'T02:00:00+08:00')
  const title = label + ' 阿士匹灵'
  const other = label + ' Other'
  const chosen = ['Unbound real excerpt A', 'Unbound real excerpt B']
  const base = { dateKey: date, name: label, enabled: true, songMode: 'SINGLE', songIds: [], lyricTitleKeys: [title], feeMode: 'FIXED', minimum: 87 }
  try {
    await db.user.createMany({ data: users.map((id) => ({ id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'synthetic-only' })) })
    await db.lyricPrescription.createMany({ data: [
      { songTitle: title, text: chosen[0], albumTitle: null },
      { songTitle: '  ' + title.toUpperCase() + ' ', text: chosen[1], albumTitle: null },
      { songTitle: title, text: 'Disabled excerpt', enabled: false },
      { songTitle: title + ' bootleg', text: 'Substring match must not enter the pool' },
      { songTitle: other, text: 'Independent title with one excerpt' },
    ] })
    assert.equal(await db.musicSong.count({ where: { title: { contains: label } } }), 0)
    const proposal = await readSpecialLyricTitle(db, title)
    assert.deepEqual(new Set(proposal.excerpts.map((row) => row.text)), new Set(chosen))
    assert.equal((await searchSpecialLyricTitles(db, title, 0)).songs.find((row) => row.id === title)?.excerptCount, 2)
    process.env.DAILY_PRESCRIPTION_LYRIC_TITLE_WRITES = '1'
    await assert.rejects(saveSpecialPrescription({ ...base, lyricTitleKeys: [label + ' absent'] }, users[0], 0, day, undefined, true), /LYRIC_POOL_REQUIRED/)
    delete process.env.DAILY_PRESCRIPTION_LYRIC_TITLE_WRITES
    await assert.rejects(saveSpecialPrescription(base, users[0], 0, day, undefined, true), /LYRIC_TITLE_WRITES_PENDING/)
    await assert.rejects(saveSpecialPrescription(base, users[0], 0, day), /LYRIC_TITLE_WRITES_PENDING/)
    process.env.DAILY_PRESCRIPTION_LYRIC_TITLE_WRITES = '1'
    await saveSpecialPrescription(base, users[0], 0, day, undefined, true)
    await saveSpecialPrescription({ ...base, songMode: 'POOL', lyricTitleKeys: [title, other], dateKey: poolDate }, users[0], 0, day, undefined, true)
    await db.user.update({ where: { id: users[0] }, data: { points: 2_147_483_647 } })
    await assert.rejects(issueEntertainmentDailyDraw(users[0], day))
    const reservation = await db.specialPrescriptionReservation.findUniqueOrThrow({
      where: { userId_dateKey_revision: { userId: users[0], dateKey: date, revision: 1 } },
    })
    assert.ok(proposal.excerpts.some((row) => row.id === reservation.lyricId && row.text === reservation.lyricText))
    assert.equal(reservation.songId, null)
    await db.user.update({ where: { id: users[0] }, data: { points: 0 } })
    await db.lyricPrescription.updateMany({ where: { id: { in: proposal.excerpts.map((row) => row.id) } }, data: { enabled: false } })
    delete process.env.DAILY_PRESCRIPTION_LYRIC_TITLE_WRITES
    const resumed = await issueEntertainmentDailyDraw(users[0], day)
    process.env.DAILY_PRESCRIPTION_LYRIC_TITLE_WRITES = '1'
    assert.equal(resumed.draw.lyric?.text, reservation.lyricText)
    assert.equal('songId' in (resumed.draw.lyric ?? {}), false)
    assert.equal((await issueEntertainmentDailyDraw(users[0], day)).draw.id, resumed.draw.id)
    await assert.rejects(issueEntertainmentDailyDraw(users[1], day), /LYRIC_POOL_REQUIRED/)
    await assert.rejects(saveSpecialPrescription({ ...base, minimum: 98 }, users[0], 1, day, undefined, true), /DAY_ALREADY_CLAIMED/)
    const stat = await getSpecialPrescriptionStats(new URLSearchParams({ dateKey: date, songId: title }))
    assert.deepEqual([stat.settled, stat.totalAmount, stat.draws.length, stat.distribution[0].count], [1, 87, 1, 1])
    await db.lyricPrescription.updateMany({ where: { id: { in: proposal.excerpts.map((row) => row.id) } }, data: { enabled: true } })
    for (const userId of users) await issueEntertainmentDailyDraw(userId, new Date(poolDate + 'T02:00:00+08:00'))
    const pool = await getSpecialPrescriptionStats(new URLSearchParams({ dateKey: poolDate }))
    assert.deepEqual(pool.distribution.map((row) => row.expectedRatio), [.5, .5])
    assert.equal(pool.distribution.reduce((n, row) => n + row.count, 0), 3)
  } finally {
    await db.pointLog.deleteMany({ where: { userId: { in: users } } })
    await db.user.deleteMany({ where: { id: { in: users } } })
    await db.specialPrescriptionDay.deleteMany({ where: { dateKey: { in: dates } } })
    await db.lyricPrescription.deleteMany({ where: { songTitle: { contains: label } } })
    await Promise.all([db.$disconnect(), prisma.$disconnect()])
  }
})
