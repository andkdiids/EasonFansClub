import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer,request as httpRequest } from 'node:http'
import { runInNewContext } from 'node:vm'
import { legacyAccountViewFromTokenClaims,legacyCredentialDigest,type LegacyAccountActor } from '../lib/web-account-legacy-view'
import { legacyAccountDocumentBootstrap } from '../lib/web-account-document-bootstrap'
import { withWebAccountIngress,getLegacyAccountRequestActor } from '../lib/web-account-ingress'
import { getCurrentUser,getSessionUserFromCookie,type SessionUser } from '../lib/auth'
import { createWebAccountHandle } from '../lib/web-account-session-fence'
import { webAccountCookieName, webAccountFenceCookieName } from '../lib/web-account-web-policy'

const a:SessionUser={id:'fixture-a',uid:1,username:'a',nickname:'A',role:'USER',sessionIssuedAtMs:1000,iat:1}
const b:SessionUser={...a,id:'fixture-b',uid:2,username:'b',nickname:'B',sessionIssuedAtMs:2000}
const aa:SessionUser={...a,sessionIssuedAtMs:3000}
const view=legacyAccountViewFromTokenClaims(a)!
test('legacy session view is stable through rolling JWT renewal, not another user or a new login',()=>{
  assert.deepEqual(legacyAccountViewFromTokenClaims({...a,iat:20000}),view)
  assert.notEqual(legacyCredentialDigest('first-signed-fixture'),legacyCredentialDigest('second-signed-fixture'))
  assert.notEqual(legacyAccountViewFromTokenClaims(aa)?.sessionVersion,view.sessionVersion)
  assert.notEqual(legacyAccountViewFromTokenClaims(b)?.sessionVersion,view.sessionVersion)
})
test('legacy document bootstrap pins original owner and issue version before browser fetch, never transfers the assertion to other origins',async()=>{
  const sent:RequestInit[]=[]
  let retire=()=>{}
  const window={ location:new URL('https://ecfc.fans/profile'), addEventListener:(name:string,fn:()=>void)=>{if(name==='ecfc:account-view-invalidated')retire=fn},
    fetch:async(_input:RequestInfo|URL,init?:RequestInit)=>{sent.push(init??{});return Response.json({ok:true})} }
  runInNewContext(legacyAccountDocumentBootstrap(view),{window,URL,Request,Response,Headers,Promise})
  assert.equal((await window.fetch('/api/profile')).status,200)
  assert.equal(new Headers(sent[0].headers).get('x-ecfc-account-legacy-owner'),a.id)
  assert.equal(new Headers(sent[0].headers).get('x-ecfc-account-legacy-session'),view.sessionVersion)
  assert.equal((await window.fetch('/api/profile',{headers:{'x-ecfc-account-legacy-owner':b.id}})).status,409)
  assert.equal((await window.fetch('https://other.example/image')).status,200)
  assert.equal(new Headers(sent[1].headers).has('x-ecfc-account-legacy-session'),false)
  retire()
  assert.equal((await window.fetch('/api/profile')).status,409)
  assert.equal(sent.length,2)
})
test('real ingress pins existing authenticated legacy actor, rejects old tabs after same-browser relogin or enrollment',async()=>{
  const resolveLegacy=async(tokens:string[]):Promise<LegacyAccountActor|null>=>{
    const user=tokens[0]==='one'?a:tokens[0]==='two'?b:tokens[0]==='three'?aa:null
    const view=legacyAccountViewFromTokenClaims(user)
    return user&&view?{user,view,credentialDigest:legacyCredentialDigest(tokens[0])}:null
  }
  const handle=createWebAccountHandle().handle
  const handler=withWebAccountIngress(async(req,res)=>{
    const actor=getLegacyAccountRequestActor()
    if(actor){
      const expected=req.headers.cookie?.split(';')[0]?.split('=')[1]
      if(expected)assert.equal(actor.credentialDigest,legacyCredentialDigest(expected))
    }
    // An admitted legacy request must also use the pinned effective user in
    // the actual auth helpers, even without a mutable Next cookie context.
    res.end(JSON.stringify({owner:actor?.view.ownerId??null,user:actor?(await getCurrentUser())?.id:null,cookieUser:actor?(await getSessionUserFromCookie())?.id:null}))
  },async()=>({containerId:'group-b',slotId:'slot-b',userId:b.id,generation:1}),()=>true,undefined,undefined,undefined,resolveLegacy)
  const server=createServer((req,res)=>{void handler(req,res)})
  await new Promise<void>(done=>server.listen(0,'127.0.0.1',done))
  const address=server.address();assert.ok(address&&typeof address!=='string')
  const call=(cookie:string,identity:ReturnType<typeof legacyAccountViewFromTokenClaims>,method='POST',path='/api/private-fixture')=>new Promise<{status:number;body:Record<string,unknown>}>((done,reject)=>{
    const req=httpRequest({host:'127.0.0.1',port:address.port,path,method,headers:{cookie,...(identity?{'x-ecfc-account-legacy-owner':identity.ownerId,'x-ecfc-account-legacy-session':identity.sessionVersion}:{})}},res=>{
      let text='';res.setEncoding('utf8');res.on('data',part=>{text+=String(part)});res.on('end',()=>done({status:res.statusCode??0,body:JSON.parse(text||'{}')}))
    });req.on('error',reject);req.end()
  })
  try {
    assert.deepEqual(await call('eason_fans_session=one',view),{status:200,body:{owner:a.id,user:a.id,cookieUser:a.id}})
    assert.equal((await call('eason_fans_session=two',view)).status,409)
    assert.equal((await call('eason_fans_session=three',view)).status,409)
    assert.equal((await call('',view)).status,409)
    assert.equal((await call(webAccountCookieName+'='+handle,view)).status,409)
    assert.deepEqual((await call('eason_fans_session=two',legacyAccountViewFromTokenClaims(b))).body,{owner:b.id,user:b.id,cookieUser:b.id})
    assert.equal((await call('eason_fans_session=two',null)).status,200)
    const marked='eason_fans_session=two; '+webAccountFenceCookieName+'=1'
    assert.equal((await call(marked,null)).status,409)
    assert.equal((await call(marked,null,'GET')).status,409)
    assert.equal((await call(marked,null,'POST','/api/auth/logout')).status,409)
    assert.equal((await call(marked,null,'POST','/api/auth/login')).status,200)
    assert.equal((await call(marked,legacyAccountViewFromTokenClaims(b))).status,200)
    assert.equal((await call(marked,view)).status,409)
    assert.equal((await call(marked,null,'HEAD','/api/auth/web-accounts')).status,200)
    const cover='/api/media/live-photo/fixture/cover?ecfcLegacyOwner='+view.ownerId+'&ecfcLegacyVersion='+view.sessionVersion
    assert.equal((await call('eason_fans_session=one',null,'GET',cover)).body.user,a.id)
    assert.equal((await call('eason_fans_session=two',null,'GET',cover)).status,409)
    assert.equal((await call('eason_fans_session=one',null,'POST',cover)).status,409)
    assert.equal((await call(webAccountCookieName+'='+handle,null,'GET',cover)).status,409)
  } finally{server.closeAllConnections();await new Promise<void>(done=>server.close(()=>done()))}
})

test('same-millisecond verified logins are isolated and rolling JWT preserves nonce',()=>{
  const first={...a,sessionNonce:'00000000-0000-4000-8000-000000000001'}
  const second={...a,sessionNonce:'00000000-0000-4000-8000-000000000002'}
  assert.notEqual(legacyAccountViewFromTokenClaims(first)?.sessionVersion,legacyAccountViewFromTokenClaims(second)?.sessionVersion)
  assert.deepEqual(legacyAccountViewFromTokenClaims({...first,iat:99999}),legacyAccountViewFromTokenClaims(first))
  assert.notEqual(legacyAccountViewFromTokenClaims(first)?.sessionVersion,view.sessionVersion)
  assert.equal(legacyAccountViewFromTokenClaims({...a,sessionNonce:'not-a-uuid'}),null)
})
