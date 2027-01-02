import {test} from 'node:test'
import assert from 'node:assert/strict'
import {SignJWT} from 'jose'
import {musicRevisionKey,signMusicLease,verifyMusicLease,leaseMatchesLiveState,MUSIC_LEASE_MAX_SECONDS} from '../lib/music-native-stream-lease'
const secret='synthetic-test-only-key-not-a-production-secret-123',now=new Date('2027-01-02T12:45:00Z'),revision=musicRevisionKey('test-private/synthetic-a','r1')!,installation='a'.repeat(64)
const base={userId:'qa-user',sessionId:'qa-session',songId:'qa-song',revisionKey:revision,installationHash:installation}
const session={id:'qa-session',userId:'qa-user',revokedAt:null as Date|null,expiresAt:new Date(now.getTime()+86400000),active:true,canPlayFull:true}
const song={id:'qa-song',published:true,sourceAudioPath:'test-private/synthetic-a',sourceAudioRevision:'r1'}
const expected={songId:base.songId,installationHash:installation}
test('valid scoped token works after normal 15 minute access expiry, caps at 8h or existing session expiration',async()=>{
 const signed=await signMusicLease(secret,base,session.expiresAt,now);const later=new Date(now.getTime()+31*60000);const claims=await verifyMusicLease(secret,signed.token,expected,later);assert.ok(claims);assert.equal(leaseMatchesLiveState(claims,session,song,later),true);assert.equal(await verifyMusicLease(secret,signed.token,expected,new Date(now.getTime()+MUSIC_LEASE_MAX_SECONDS*1000)),null)
 const short=new Date(now.getTime()+60_000),limit=await signMusicLease(secret,base,short,now);assert.equal(limit.expiresAt,short.toISOString());assert.equal(await verifyMusicLease(secret,limit.token,expected,short),null)
})
test('reject wrong song, installation, signing key, normal mobile access token or tampered signature',async()=>{
 const signed=await signMusicLease(secret,base,session.expiresAt,now);assert.equal(await verifyMusicLease(secret,signed.token,{...expected,songId:'other'},now),null);assert.equal(await verifyMusicLease(secret,signed.token,{...expected,installationHash:'b'.repeat(64)},now),null);assert.equal(await verifyMusicLease(secret+'different',signed.token,expected,now),null);assert.equal(await verifyMusicLease(secret,signed.token+'x',expected,now),null)
 const mobile=await new SignJWT({typ:'mobile_access',sid:'qa-session'}).setProtectedHeader({alg:'HS256'}).setIssuer('ecfc').setAudience('ecfc-mobile').setSubject('qa-user').setIssuedAt(Math.floor(+now/1000)).setExpirationTime(Math.floor(+now/1000)+900).sign(new TextEncoder().encode(secret));assert.equal(await verifyMusicLease(secret,mobile,expected,now),null)
})
test('live session logout/expiry/account switch/ban, permission removal, missing publication and source revision rotation all reject',async()=>{
 const v=await signMusicLease(secret,base,session.expiresAt,now),claims=await verifyMusicLease(secret,v.token,expected,now);assert.ok(claims)
 for(const s of [null,{...session,revokedAt:now},{...session,expiresAt:now},{...session,id:'other'},{...session,userId:'other'},{...session,active:false},{...session,canPlayFull:false}])assert.equal(leaseMatchesLiveState(claims,s,song,now),false)
 for(const s of [null,{...song,id:'wrong'},{...song,published:false},{...song,sourceAudioRevision:'r2'},{...song,sourceAudioPath:'other'},{...song,sourceAudioRevision:null}])assert.equal(leaseMatchesLiveState(claims,session,s,now),false)
 assert.equal(musicRevisionKey('a',null),null);await assert.rejects(()=>signMusicLease(secret,base,session.expiresAt,now,MUSIC_LEASE_MAX_SECONDS+1));await assert.rejects(()=>signMusicLease('short',base,session.expiresAt,now));await assert.rejects(()=>signMusicLease(secret,base,now,now))
})
