import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
const source=readFileSync('scripts/deploy-production-git.sh','utf8').replace(/\r\n/g,'\n')
const keys=['VOICE_COMMENT_RUNTIME_ENABLED','VOICE_COMMENT_WORKER_ENABLED','VOICE_COMMENT_RELEASE_READY','VOICE_COMMENT_TRANSCRIPTION_READY'] as const
const env=(bits:string)=>Object.fromEntries(keys.map((key,i)=>[key,bits[i]]))
const paired=source.match(/node <<'RANKING_NODE'\n([\s\S]*?)\nRANKING_NODE/)?.[1]
const candidate=source.match(/(  const voiceFlags = Object.fromEntries\([\s\S]*?)\n\s*\/\/ PM2 merges old process environments/)?.[1]
function pair(web:Record<string,string>,worker:Record<string,string>){
 assert.ok(paired);const process={exitCode:0};runInNewContext(paired,{require:()=>({apps:[{name:'easonfansclub',env:web},{name:'instagram-sync-worker',env:worker}]}),process});return process.exitCode===0
}
function selected(name:string,flags:Record<string,string>){assert.ok(candidate);return runInNewContext(`(function(appName,app){${candidate}\nreturn voiceFlags})(appName,app)`,{appName:name,app:{env:flags}})}
test('actual paired deploy validator is dark by default, rejects unpaired or unchecked voice activation and allows only correct explicit roles',()=>{
 assert.equal(pair(env('0000'),env('0000')),true);assert.equal(pair({},{}),true)
 assert.equal(pair(env('1010'),env('1110')),true)
 for(const [web,worker] of [['1010','0000'],['1110','1110'],['0010','0010'],['1011','1111'],['1010','1100'],['1001','1100'],['x000','0000']])assert.equal(pair(env(web),env(worker)),false,web+'/'+worker)
})
test('actual per-process environment generation zeroes inherited voice flags on old/dark rollback and enforces role restrictions',()=>{
 assert.equal(JSON.stringify(selected('easonfansclub',{})),JSON.stringify(env('0000')))
 assert.equal(JSON.stringify(selected('instagram-sync-worker',env('1110'))),JSON.stringify(env('1110')))
 assert.throws(()=>selected('easonfansclub',env('1110')))
 assert.throws(()=>selected('instagram-sync-worker',env('1010')))
 assert.throws(()=>selected('instagram-sync-worker',env('1111')))
 assert.throws(()=>selected('easonfansclub',env('0010')))
 assert.match(source,/\.\.\.voiceFlags,\s*\n/)
})
