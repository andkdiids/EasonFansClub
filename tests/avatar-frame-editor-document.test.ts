import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyFrameDocument, parseFrameDocument, editorAvatarGeometry } from '../lib/studio/frame-document'
const layer = { id:'body',assetId:'owned-asset',kind:'BODY',name:'主体',x:512,y:512,scale:1,rotation:0,opacity:1,visible:true,locked:false }
test('frame documents normalize only supported data and asset IDs',()=>{
 const value={...emptyFrameDocument(),layers:[layer],unexpectedUrl:'https://untrusted.test/image.png'}
 const d=parseFrameDocument(value);assert.ok(d);assert.equal('unexpectedUrl' in d,false)
 assert.equal(parseFrameDocument({...value,layers:[{...layer,assetId:'https://other/image.png'}]}),null)
 for(const change of [{x:NaN},{scale:Infinity},{opacity:-1},{visible:'yes'}])assert.equal(parseFrameDocument({...value,layers:[{...layer,...change}]}),null)
 assert.equal(parseFrameDocument({...value,layers:[layer,layer]}),null)
 assert.equal(parseFrameDocument({...value,layers:[layer,{...layer,id:'second'}]}),null)
})
test('mode changes retain layer geometry and independent decorations',()=>{
 const d={...emptyFrameDocument(),layers:[layer,{...layer,id:'decoration',kind:'DECORATION',x:17,opacity:0.3}]}
 const free=parseFrameDocument(d),crop=parseFrameDocument({...d,mode:'AUTO_CROP'})
 assert.ok(free&&crop);assert.deepEqual(free.layers,crop.layers)
 assert.equal(editorAvatarGeometry().avatarSize,819.2)
 assert.equal(editorAvatarGeometry().avatarLeft,102.39999999999998)
})
