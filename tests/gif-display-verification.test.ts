import test from 'node:test'
import assert from 'node:assert/strict'
import { gifCompressionPhase, verifyGifDisplay, type GifAnimation } from '../lib/gif-display-verification'

const rgba = [255,0,0,255, 0,0,0,0, 0,255,0,255, 0,0,0,0]
function clip(width=2, height=2, loop:number|null=0, pixels=rgba, delays=[0,7]): GifAnimation {
  return {width,height,loop,frames:(async function*(){for(const delayCentiseconds of delays) yield {delayCentiseconds,rgba:Uint8Array.from(pixels)}})()}
}
const gate = {mode:'LOSSLESS',framePixels:64,maxFrames:10} as const
test('the exact decimal display boundary does not recompress valid smaller originals',()=>{
  assert.equal(gifCompressionPhase(4_999_999),'VERIFY_ORIGINAL')
  assert.equal(gifCompressionPhase(5_000_000),'LOSSLESS')
  assert.equal(gifCompressionPhase(100_000_000),'LOSSLESS')
})
test('the decoded-frame gate verifies exact timing, loops, alpha and visible palette',async()=>{
  assert.deepEqual(await verifyGifDisplay(clip(),clip(),4_999_999,gate),
    {frames:2,durationCentiseconds:7,transparent:true,width:2,height:2,bytes:4_999_999})
  await assert.rejects(verifyGifDisplay(clip(),clip(),5_000_000,gate),/GIF_DISPLAY_TOO_LARGE/)
  await assert.rejects(verifyGifDisplay(clip(),clip(2,2,null),10,gate),/LOOP_CHANGED/)
  await assert.rejects(verifyGifDisplay(clip(),clip(2,2,0,rgba,[7]),10,gate),/DELAY_CHANGED/)
  await assert.rejects(verifyGifDisplay(clip(),clip(2,2,0,rgba,[0]),10,gate),/FRAME_COUNT_CHANGED/)
  const flattened=rgba.map((n,i)=>i%4===3?255:n)
  await assert.rejects(verifyGifDisplay(clip(),clip(2,2,0,flattened),10,gate),/TRANSPARENCY_CHANGED/)
  const recolored=[...rgba];recolored[0]=254
  await assert.rejects(verifyGifDisplay(clip(),clip(2,2,0,recolored),10,gate),/FRAME_PIXELS_CHANGED/)
})
test('resizing accepts only the aspect-preserving sampled reference and finite work',async()=>{
  const input=[255,0,0,255,0,0,0,0,0,255,0,255,0,0,0,0,0,0,255,255,0,0,0,0,255,255,0,255,0,0,0,0]
  const empty=[0,0,0,0,0,0,0,0]
  await assert.rejects(verifyGifDisplay(clip(4,2,0,input),clip(2,1,0,empty),10,{...gate,mode:'RESIZE'}),/COVERAGE_LOST/)
  input.splice(20,4,0,0,255,255)
  const output=[0,0,255,255,0,0,0,0]
  const resize={...gate,mode:'RESIZE'} as const
  assert.equal((await verifyGifDisplay(clip(4,2,0,input),clip(2,1,0,output),10,resize)).frames,2)
  await assert.rejects(verifyGifDisplay(clip(4,2,0,input),clip(3,1,0,output),10,resize),/DIMENSIONS_CHANGED/)
  await assert.rejects(verifyGifDisplay(clip(),clip(),10,{...gate,maxFrames:1}),/DECODE_BUDGET/)
})
