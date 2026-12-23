import { createHmac, timingSafeEqual } from 'node:crypto'
const keyPattern=/^avatar-frames\/[a-zA-Z0-9_-]{1,100}\/[a-f0-9-]{36}\/motion-original\.gif$/
const ttl=24*60*60*1000
type Reference={owner:string;key:string;url:string}
export function isDynamicAvatarFrameReference(key:string,url=''){return /motion-original\.gif$/i.test(key)||/\.gif(?:[?#]|$)/i.test(url)||/\.gif$/i.test(key)}
function valid(ref:Reference){
  return keyPattern.test(ref.key)&&ref.key.startsWith('avatar-frames/'+ref.owner+'/')&&ref.url.startsWith('https://')&&!/[?#]/.test(ref.url)&&ref.url.endsWith('/'+ref.key)
}
function sign(encoded:string){
  const secret=process.env.JWT_SECRET?.trim()
  if(!secret||secret.length<32||secret==='dev-secret-change-before-production')return null
  return createHmac('sha256',secret).update('avatar-frame-gif:v2:').update(encoded).digest()
}
export function issueAvatarFrameGifReceipt(ref:Reference,now=Date.now()){
  if(!valid(ref))return null
  const encoded=Buffer.from(JSON.stringify({...ref,expires:now+ttl})).toString('base64url')
  const signature=sign(encoded)
  return signature?encoded+'.'+signature.toString('base64url'):null
}
export function verifyAvatarFrameGifReceipt(token:unknown,ref:Reference,now=Date.now()){
  if(!valid(ref)||typeof token!=='string'||token.length>2048||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))return false
  const [encoded,mac]=token.split('.'),expected=sign(encoded),given=Buffer.from(mac,'base64url')
  if(!expected||expected.length!==given.length||!timingSafeEqual(expected,given))return false
  try{const data=JSON.parse(Buffer.from(encoded,'base64url').toString('utf8'));return data.owner===ref.owner&&data.key===ref.key&&data.url===ref.url&&Number.isSafeInteger(data.expires)&&data.expires>now&&data.expires<=now+ttl}
  catch{return false}
}
