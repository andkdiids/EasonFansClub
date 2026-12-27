import assert from 'node:assert/strict'
import test from 'node:test'
import { droppedImageMime, hasExternalFileDrag, normalizeDroppedImageTypes, readDroppedFiles, MAX_DESKTOP_PHOTO_DROP_FILES } from '../lib/desktop-image-drop'

test('only external files are admitted; folders, empty inputs and raw selection limits are guarded',()=>{
  const file=new File(['fixture'],'arbitrary.png',{type:'image/png'})
  const transfer=(files:File[],items:unknown[]=[],types=['Files'])=>({files,items,types} as unknown as DataTransfer)
  assert.equal(hasExternalFileDrag(transfer([],[],['text/plain'])),false)
  assert.equal(hasExternalFileDrag(transfer([file])),true)
  assert.deepEqual(readDroppedFiles(transfer([file]),18),{files:[file]})
  assert.match(readDroppedFiles(transfer([file],[{kind:'file',webkitGetAsEntry:()=>({isDirectory:true})}]),18).error||'',/文件夹/)
  assert.match(readDroppedFiles(transfer(Array.from({length:19},()=>file)),MAX_DESKTOP_PHOTO_DROP_FILES).error||'',/18/)
  assert.ok(readDroppedFiles(transfer([new File([],'folder')]),18).error)
})

test('numeric or misleading names keep actual image bytes and known MIME, unrelated data is not renamed',async()=>{
  const png=new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,13])
  const file=new File([png],'乱名.dat',{type:'application/octet-stream',lastModified:1234})
  const textFile=new File(['text'],'report.txt',{type:'text/plain'})
  assert.equal(await droppedImageMime(file),'image/png')
  const [normalized,unmodified]=await normalizeDroppedImageTypes([file,textFile])
  assert.equal(normalized.name,file.name)
  assert.equal(normalized.type,'image/png')
  assert.equal(normalized.lastModified,1234)
  assert.deepEqual(new Uint8Array(await normalized.arrayBuffer()),png)
  assert.equal(unmodified,textFile)
})
