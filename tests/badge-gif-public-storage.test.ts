import { strict as assert } from 'node:assert'
import { mkdtemp, realpath, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createBadgeGifSourceDisk } from '../lib/badge-gif-source-disk'
import { badgeGifPublicDetailPosterKey, badgeGifPublicDisplayKey, getVerifiedPublicBadgeMotion } from '../lib/badge-gif-public-display'

const id = '12345678-abcd-abcd-abcd-123456789abc'
const lease = '87654321-abcd-abcd-abcd-123456789abc'
test('only verified output keys have a public media mapping', () => {
  const display = 'badge-gif/ready/' + id + '/' + lease + '/display.gif'
  assert.equal(badgeGifPublicDisplayKey(display, id), 'badges/motion/' + id + '/' + lease + '/display.gif')
  assert.equal(badgeGifPublicDisplayKey(display, lease), null)
  assert.equal(badgeGifPublicDetailPosterKey(display, id), 'badges/motion/' + id + '/' + lease + '/detail-v1.webp')
  assert.equal(badgeGifPublicDetailPosterKey(display, lease), null)
  assert.equal(badgeGifPublicDetailPosterKey('badge-gif/raw/' + id + '/original.gif'), null)
  assert.equal(badgeGifPublicDisplayKey('badge-gif/raw/' + id + '/original.gif'), null)
  assert.equal(badgeGifPublicDisplayKey(display.replace(lease, '..')), null)
})
test('local originals remain unchanged and cannot be overwritten', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gif-source-qa-')))
  const original = join(root, 'input')
  const source = createBadgeGifSourceDisk(root)
  assert.ok(source)
  const key = 'badge-gif/raw/' + id + '/original.gif'
  try {
    await writeFile(original, 'fixture')
    await source.storeSource(key, original, 7)
    const flow = await source.openSource(key, 7, new AbortController().signal)
    const parts = []
    for await (const p of flow) parts.push(p)
    assert.equal(Buffer.concat(parts).toString(), 'fixture')
    await writeFile(original, 'altered')
    await assert.rejects(source.storeSource(key, original, 7), /EEXIST/)
    assert.equal((await readFile(join(root, id + '.gif'))).toString(), 'fixture')
    await assert.rejects(source.openSource(key, 6, new AbortController().signal), /GIF_SOURCE_STORAGE_INVALID/)
    await assert.rejects(source.storeSource('badge-gif/raw/../original.gif', original, 7), /GIF_SOURCE_STORAGE_INVALID/)
  } finally {
    await rm(join(root, 'input'), { force: true })
    await rm(join(root, id + '.gif'), { force: true })
    const { rmdir } = await import('node:fs/promises')
    await rmdir(root)
  }
})

test('public motion detail hint and URL use the same verified revision and strict authorization gate',()=>{
  const asset={id,state:'READY',displayKey:'badge-gif/ready/'+id+'/'+lease+'/display.gif',displayBytes:5926178,verifiedAt:new Date(0)}
  const badge={visibility:'PUBLIC',isActive:true,isEnabled:true,MotionAsset:asset}
  assert.deepEqual(getVerifiedPublicBadgeMotion(badge),{key:'badges/motion/'+id+'/'+lease+'/display.gif',detailKey:'badges/motion/'+id+'/'+lease+'/detail-v1.webp',displayBytes:5926178})
  for (const patch of [{visibility:'HIDDEN'},{visibility:'SECRET'},{isActive:false},{isEnabled:false},{MotionAsset:null}]) assert.equal(getVerifiedPublicBadgeMotion({...badge,...patch}),null)
  for(const patch of [{state:'QUEUED'},{verifiedAt:null},{displayBytes:0},{displayBytes:7000000},{displayKey:'badge-gif/raw/'+id+'/original.gif'},{id:lease}])assert.equal(getVerifiedPublicBadgeMotion({...badge,MotionAsset:{...asset,...patch}}),null)
})
