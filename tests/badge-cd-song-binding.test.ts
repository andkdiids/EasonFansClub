import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCdSongBinding,validCdSongRange } from '../lib/badge-cd-song-binding'
const data={songId:'different-version-id',startMs:45000,durationMs:60000,enabled:true}
test('accepts stable song ID and an exact 60-second interval',()=>{
  const value=parseCdSongBinding(data)!
  assert.deepEqual(value,data)
  assert.equal(validCdSongRange(value,105000,120),true)
  assert.equal(validCdSongRange(value,104999,120),false)
  assert.equal(validCdSongRange(value,null,105),true)
  assert.equal(validCdSongRange(value,null,null),false)
})
test('rejects invalid ranges, invalid IDs and unsafe input',()=>{
  for(const v of [{startMs:-1},{durationMs:0},{durationMs:60001},{durationMs:1.2},{startMs:Infinity},{startMs:'1'},{songId:'a/b'},{enabled:1},{startMs:2147483647}])
    assert.equal(parseCdSongBinding({...data,...v}),null)
})
