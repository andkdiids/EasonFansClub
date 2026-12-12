
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import a from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import prisma from '@prisma/client';
import nextServer from 'next/server.js';
// Exercise the real NextResponse handlers in a restricted local VM.
// Prisma SQL construction is real; authentication and database effects are fixture stubs.
const base=fileURLToPath(new URL('../../',import.meta.url));
const {Prisma}=prisma,{NextResponse}=nextServer;
function load(p,require) {
 const f=path.join(base,p);
 const t=ts.transpileModule(fs.readFileSync(f,'utf8'),{reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
 a.deepEqual(t.diagnostics,[]);
 const e={};vm.runInNewContext(t.outputText,{exports:e,require,URL,Date,Request,Response,console,Error,process:{env:{NODE_ENV:process.env.NODE_ENV,DIRECT_SEQUENCE_QA_ACTIVATED:process.env.DIRECT_SEQUENCE_QA_ACTIVATED}}});return e;
}
const policy=load('lib/direct-message-unread-policy.ts',()=>({Prisma}));
const at=new Date('2026-12-11Z');
const part={recipient:{lastReadAt:null,clearedAt:null,lastReadSequence:0n,clearedSequence:0n,isDeleted:false,userId:'recipient'},sender:{lastReadAt:null,clearedAt:null,lastReadSequence:0n,clearedSequence:0n,isDeleted:false,userId:'sender'}};
const messages=[];
const old={id:'legacy',sequence:null,createdAt:new Date(+at-1000),conversationId:'c',senderId:'sender',moderationStatus:'APPROVED',type:'TEXT',content:'legacy'};
messages.push(old);
let seq=0n, inTx=false, parentLock=false, noAccessAtMutation=false, push=0, membershipRemoved=false;
const effects=[];
function check(row,q){return Object.entries(q).every(([k,v])=>{
 if(k==='AND')return v.every(c=>check(row,c));
 if(k==='OR')return v.some(c=>check(row,c));
 if(v===null)return row[k]===null;
 if(v&&typeof v==='object'&&!(v instanceof Date))return Object.entries(v).every(([op,t])=>op==='gt'?row[k]!==null&&row[k]>t:op==='lt'?row[k]!==null&&row[k]<t:op==='not'?row[k]!==t:false);
 return v instanceof Date?+row[k]===+v:row[k]===v;
})}
const db={
 conversation:{
  findFirst:async({where})=>part[where.ConversationParticipant.some.userId]?.isDeleted===false?{id:'c',ConversationParticipant:Object.values(part)}:null,
  update:async({where,data})=>{a.ok(inTx);a.equal(where.id,'c');a.equal(data.lastMessageSequence.increment,1);parentLock=true;return {lastMessageSequence:++seq}},
  updateMany:async()=>{a.ok(inTx&&parentLock);return {count:1}}
 },
 user:{findFirst:async({where})=>part[where.id]?{id:where.id}:null},
 conversationParticipant:{
  findUnique:async({where})=>part[where.conversationId_userId.userId]??null,
  updateMany:async({where,data})=>{
   a.ok(inTx&&parentLock);
   a.equal(where.isDeleted,false);
   if(noAccessAtMutation){noAccessAtMutation=false;membershipRemoved=true;return {count:0}}
   Object.assign(part[where.userId],data);return {count:1};
  }
 },
 directMessage:{
  create:async({data})=>{
   a.ok(inTx&&parentLock);
   a.equal(data.sequence,seq);
   const row={...data,id:seq===1n?'z-anchored':seq===2n?'a-later':'m-'+seq,createdAt:at,moderationStatus:'APPROVED'};
   messages.push(row);return row;
  },
  findUnique:async({where})=>messages.find(m=>m.clientMessageId===where.senderId_clientMessageId.clientMessageId&&m.senderId===where.senderId_clientMessageId.senderId)??null,
  findFirst:async({where})=>messages.find(m=>check(m,where))??null,
  findMany:async({where,orderBy})=>messages.filter(m=>check(m,where)).sort((x,y)=>{
   for(const sort of orderBy){
    const [[k,dir]]=Object.entries(sort), u=x[k],v=y[k];
    const cmp=u===v?0:u===null?-1:v===null?1:u<v?-1:u>v?1:0;
    if(cmp)return cmp*(dir==='asc'?1:-1);
   }return 0;
  })
 },
 $transaction:async(fn)=>{a.ok(!inTx);inTx=true;parentLock=false;try{return await fn(db)}finally{inTx=false;parentLock=false}},
 $queryRaw:async(strings,...vals)=>{
  const sql=Prisma.sql(strings,...vals);
  if(sql.sql.includes('FOR UPDATE')){a.ok(inTx);a.equal(vals[0],'c');parentLock=true;return [{lastMessageSequence:seq}]}
  a.ok(!inTx);
  a.match(sql.sql,/dm\.sequence > cp\.lastReadSequence/);
  a.match(sql.sql,/EXISTS .*ConversationParticipant peer/s);
  const p=part[sql.values[0]];
  const count=messages.filter(m=>m.senderId!==p.userId &&
    (m.sequence!==null?m.sequence>p.lastReadSequence&&m.sequence>p.clearedSequence:
      (!p.lastReadAt||m.createdAt>p.lastReadAt)&&(!p.clearedAt||m.createdAt>p.clearedAt))).length;
  return count?[{conversationId:'c',count:BigInt(count)}]:[];
 },
 $executeRaw:async(strings,s,when,_when,conversationId,userId)=>{
  a.ok(inTx&&parentLock);a.equal(conversationId,'c');a.equal(s,seq);part[userId].lastReadSequence=s;part[userId].lastReadAt=when;return 1;
 }
};
let who='recipient';
const loaderStubs={
 '@prisma/client':{Prisma},'next/server':{NextResponse},
 '@/lib/prisma':{prisma:db},'@/lib/direct-message-unread-policy':policy,
 '@/lib/security':{
  enforceApiRateLimit:async()=>null,
  unauthenticatedResponse:()=>new Response(null,{status:401}),
  rejectInvalidRequestOrigin:req=>req.headers.get('origin')==='https://wrong.invalid'?new Response(null,{status:403}):null,
  requireRequestUser:async req=>req.headers.get('x-fixture-user')?{user:{id:req.headers.get('x-fixture-user')}}:{response:new Response(null,{status:401})},
  sanitizeText:x=>x,
 },
 '@/lib/auth':{getCurrentUser:async()=>who?{id:who}:null},
 '@/lib/realtime':{emitRealtime:(id,name,p)=>effects.push({id,name,p}),emitRealtimeMany:(id,name,p)=>effects.push({id,name,p})},
 '@/lib/relation':{getConversationRelation:async()=>({isMutual:true}),getMessagePermission:async()=>({allowed:true,mode:'NORMAL'}),lockedMessagePermission:async()=>({allowed:true,mode:'NORMAL'})},
 '@/lib/relation-lock':{withRelationRetry:async fn=>fn(),lockRelationPair:async()=>{a.ok(inTx)}},
 '@/lib/sticker-pack-history':{historicalStickerSelect:{},historicalStickerUrl:()=>null},
 '@/lib/media-url':{toPublicMediaUrl:(x)=>x},
 '@/lib/direct-message-idempotency':{sameDirectMessageAttempt:(m,x)=>m.content===x.content&&m.conversationId===x.conversationId},
 '@/lib/content-moderation':{checkBannedWords:async()=>({blocked:false}),publicModerationText:x=>x},
 '@/lib/mobile-push':{queueDirectMessagePush:async()=>{push++}},
 '@/lib/direct-message-quote':{directMessageReferenceId:x=>x??null},
 '@/lib/direct-message-quote-server':{getVisibleQuotedTargets:async()=>new Map(),resolveDirectQuoteViews:async()=>new Map(),DIRECT_QUOTE_CHECK_LIMIT:8},
 '@/lib/post-share-types':{parsePostShareSnapshot:()=>null},
 '@/lib/material-share-types':{parseMaterialShareSnapshot:()=>null},
 '@/lib/post-share-service':{resolvePostShareViews:async()=>new Map()},
 '@/lib/material-share-service':{resolveMaterialShareViews:async()=>new Map()},
};
const loader=name=>loaderStubs[name]??{};
loaderStubs['@/lib/direct-conversation-read']=load('lib/direct-conversation-read.ts',loader);
const route=x=>load('app/api/direct-conversations/[conversationId]/'+x+'/route.ts',loader);
const [send,read,clear]=['messages','read','clear'].map(route);
const input={params:Promise.resolve({conversationId:'c'})};
const option=(user,body,origin='https://local.invalid')=>({method:'POST',headers:{...(user?{'x-fixture-user':user}:{}),origin,'content-type':'application/json'},body:JSON.stringify(body)});
const req=(user,body,origin)=>new Request('https://local.invalid/c',option(user,body,origin));
const get=(user,s='')=>send.GET(new Request('https://local.invalid/c'+s,{headers:{'x-fixture-user':user}}),input);
(async()=>{
 a.equal((await read.POST(req('recipient',{messageId:'legacy'},'https://wrong.invalid'),input)).status,403);
 a.equal((await read.POST(req(null,{messageId:'legacy'}),input)).status,401);
 a.equal((await read.POST(req('outsider',{messageId:'legacy'}),input)).status,404);
 a.equal((await read.POST(req('recipient',{messageId:{} }),input)).status,400);
 const first={content:'first',clientMessageId:'11111111-1111-4111-8111-111111111111'};
 const second={content:'later',clientMessageId:'22222222-2222-4222-8222-222222222222'};
 let r=await send.POST(req('sender',first),input);
 a.equal(r.status,201);a.equal((await r.json()).message.sequence,'1');
 r=await send.POST(req('sender',second),input);a.equal(r.status,201);a.equal((await r.json()).message.sequence,'2');
 a.equal(push,2);
 r=await send.POST(req('sender',second),input);a.equal(r.status,200);a.equal((await r.json()).duplicate,true);a.equal(seq,2n);a.equal(push,2);
 r=await get('recipient','?order=commit');
 const ordered=await r.json();a.equal(ordered.cursor,'s:2');a.equal(ordered.messages.map(x=>x.id).join(','),'legacy,z-anchored,a-later');
 const legacy=await (await get('recipient')).json();a.match(legacy.cursor,/Z\|z-anchored$/);
 const future=await (await get('recipient','?order=commit&after=s:1')).json();a.deepEqual(future.messages.map(x=>x.id),['a-later']);
 const before=effects.length;
 r=await read.POST(req('recipient',{messageId:'z-anchored'}),input);a.equal(r.status,200);
 a.deepEqual(await r.json(),{readAt:at.toISOString(),readSequence:'1',unreadCount:1});
 a.deepEqual(effects.slice(before).map(x=>x.id),['recipient']);
 const afterRead=effects.length;
 r=await read.POST(req('recipient',{messageId:'legacy'}),input);a.equal((await r.json()).readSequence,'1');a.equal(effects.length,afterRead);
 noAccessAtMutation=true;
 r=await read.POST(req('recipient',{messageId:'a-later'}),input);a.equal(r.status,404);a.equal(membershipRemoved,true);a.equal(effects.length,afterRead);
 r=await clear.POST(req('recipient',{}),input);a.equal(r.status,200);a.equal((await r.json()).clearedSequence,'2');
 a.equal(part.sender.clearedSequence,0n);
 a.deepEqual(effects.slice(afterRead).map(x=>x.id),['recipient']);
 r=await read.POST(req('recipient',{messageId:'a-later'}),input);a.equal(r.status,404);
 r=await send.POST(req('sender',{content:'post-clear',clientMessageId:'33333333-3333-4333-8333-333333333333'}),input);
 a.equal(r.status,201);a.equal((await r.json()).message.sequence,'3');
 const visible=await (await get('recipient','?order=commit')).json();a.deepEqual(visible.messages.map(x=>x.id),['m-3']);
 console.log('Actual read/clear/messages GET+POST with fixture DB PASS: scoped auth, origin, same-ms next stays unread, idempotency, peer-private clears, membership-loss CAS, and old timestamp/new sequence cursor/replies.');
})().catch(error=>{console.error(error);process.exitCode=1});
