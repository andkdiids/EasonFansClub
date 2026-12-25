import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { spoolBadgeGifSource } from '../lib/badge-gif-source-upload'

async function withFile(run: (path: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'badge-gif-spool-qa-'))
  const path = join(dir, 'upload.gif')
  try { await run(path) }
  finally { await unlink(path).catch(() => {}); await rmdir(dir) }
}
function source(data: Uint8Array, type = 'image/gif') {
  const body = new ReadableStream<Uint8Array>({ start(stream) {
    stream.enqueue(data.subarray(0, 3))
    stream.enqueue(data.subarray(3))
    stream.close()
  } })
  return new Request('https://site.invalid/api/admin/badges/motion', {
    method: 'POST', headers: { 'content-type': type }, body, duplex: 'half',
  } as RequestInit & { duplex: 'half' })
}

test('GIF upload performs bounded streaming and preserves exact raw source bytes for durable verification', async () => {
  const valid = Buffer.from('GIF89a-synthetic-source-metadata')
  await withFile(async path => {
    const result = await spoolBadgeGifSource(source(valid), path, 100)
    assert.equal(result.bytes, valid.byteLength)
    assert.equal(result.sha256, createHash('sha256').update(valid).digest('hex'))
    assert.deepEqual(await readFile(path), valid)
  })
  await withFile(async path => assert.rejects(spoolBadgeGifSource(source(valid), path, 10), { status: 413 }))
  await withFile(async path => assert.rejects(spoolBadgeGifSource(source(valid, 'image/png'), path), { status: 415 }))
  await withFile(async path => assert.rejects(spoolBadgeGifSource(source(Buffer.from('STATIC-pretending-gif')), path), { status: 422 }))
})
