import assert from 'node:assert/strict'
import test from 'node:test'
import { setPinnedUploadView } from '../lib/web-account-upload-view'
test('same-origin XHR upload attaches only the original non-secret document view',()=>{
  const rows:Record<string,string>={}
  const xhr={setRequestHeader:(name:string,value:string)=>{rows[name]=value}}
  setPinnedUploadView(xhr,{})
  assert.deepEqual(rows,{})
  setPinnedUploadView(xhr,{ecfcAccountScope:'fixture-group:17'})
  assert.deepEqual(rows,{'x-ecfc-account-container':'fixture-group','x-ecfc-account-generation':'17'})
  assert.throws(()=>setPinnedUploadView(xhr,{ecfcAccountScope:'other:0'}))
  assert.throws(()=>setPinnedUploadView(xhr,{ecfcAccountScope:'other:3:unexpected'}))
  for(const key of Object.keys(rows))delete (rows as Record<string,string>)[key]
  setPinnedUploadView(xhr,{ecfcLegacyOwner:'fixture-old',ecfcLegacyVersion:'a'.repeat(64)})
  assert.deepEqual(rows,{'x-ecfc-account-legacy-owner':'fixture-old','x-ecfc-account-legacy-session':'a'.repeat(64)})
  assert.throws(()=>setPinnedUploadView(xhr,{ecfcLegacyOwner:'fixture-old'}))
})
