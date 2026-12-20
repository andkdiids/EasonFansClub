import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rmdir, unlink, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { gifCompressionPhase, verifyGifDisplay, type GifAnimation } from '../lib/gif-display-verification'

const command = promisify(execFile)
const binary = process.env.GIFSICLE_QA_PROGRAM
const binaryDir = process.env.GIFSICLE_QA_DEBIAN_DIR

// Known, tiny fixtures only. This decoder stores all frames and must not be
// used as the production worker's untrusted-input decoder.
async function decodeFixture(path: string): Promise<GifAnimation> {
  const image = sharp(path, { animated:true, failOn:'warning', limitInputPixels:100_000 })
  const {width, pageHeight:height, pages, delay, loop, format} = await image.metadata()
  assert.equal(format,'gif')
  assert.ok(width && height && pages && delay && delay.length===pages)
  const pixels = await image.ensureAlpha().raw().toBuffer()
  assert.equal(pixels.length,width*height*4*pages)
  const stride=width*height*4
  return {width,height,loop:loop??null,frames:(async function*(){
    for(let i=0;i<pages;i++) yield {rgba:pixels.subarray(i*stride,(i+1)*stride),delayCentiseconds:delay[i]/10}
  })()}
}

async function makeFixture(path:string) {
  const width=120,height=60,pages=3
  const pixels=Buffer.alloc(width*height*pages*4)
  for(let p=0;p<pages;p++) for(let y=8;y<50;y++) for(let x=10+p*12;x<50+p*12;x++){
    if((x+y)%11===0)continue
    const i=((p*height+y)*width+x)*4
    pixels[i]=p===0?255:30
    pixels[i+1]=p===1?255:30
    pixels[i+2]=p===2?255:30
    pixels[i+3]=255
  }
  const gif=await sharp(pixels,{raw:{width,height:height*pages,channels:4,pageHeight:height}})
    .gif({loop:3,delay:[30,70,100],dither:0,keepDuplicateFrames:true}).toBuffer()
  assert.equal(gif.at(-1),0x3b)
  // Deliberate comment bloat exercises the threshold without pretending this
  // is representative of a 5 MB animation's actual pixel payload.
  const block=Buffer.alloc(256,0x58); block[0]=255
  await writeFile(path,Buffer.concat([gif.subarray(0,-1),Buffer.from([0x21,0xfe]),
    ...Array.from({length:20_000},()=>block),Buffer.from([0]),gif.subarray(-1)]))
}

test('real transparent GIF survives optimization without changing composed frames', {skip:!binary&&!binaryDir}, async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ecfc-gif-v3-'))
  try {
    const input=join(dir,'input.gif'),output=join(dir,'output.gif')
    await makeFixture(input)
    const options=['--no-ignore-errors','-Okeep-empty','--no-comments','-O3']
    const execOpts={timeout:30_000,maxBuffer:64_000}
    const run=await (binary ? command(binary,[...options,input,'-o',output],execOpts) :
      command('docker',['run','--rm','--network=none','--memory=384m','--cpus=1',
        '--mount','type=bind,source='+dir+',target=/frames',
        '--mount','type=bind,source='+binaryDir+',target=/gifsicle,readonly',
        'node:22-bookworm-slim','/gifsicle/usr/bin/gifsicle',...options,'/frames/input.gif','-o','/frames/output.gif'],execOpts))
    assert.equal(run.stderr,'')
    const originalSize=(await stat(input)).size,displaySize=(await stat(output)).size
    assert.equal(gifCompressionPhase(originalSize),'LOSSLESS')
    const reference=await decodeFixture(input),candidate=await decodeFixture(output)
    assert.equal(reference.loop,3)
    const result=await verifyGifDisplay(reference,candidate,displaySize,{mode:'LOSSLESS',framePixels:100_000,maxFrames:10})
    assert.deepEqual([result.width,result.height,result.frames,result.durationCentiseconds,result.transparent],[120,60,3,20,true])
    t.diagnostic(JSON.stringify({originalBytes:originalSize,...result}))
  } finally { await Promise.allSettled(['input.gif','output.gif'].map(file=>unlink(join(dir,file)))); await rmdir(dir) }
})
