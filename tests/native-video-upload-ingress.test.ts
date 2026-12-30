import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
test('native ordinary video upload admits only exact GET and POST and preserves owner-scoped authentication',()=>{
 const middleware=readFileSync('middleware.ts','utf8'),route=readFileSync('app/api/media/post-video/upload/route.ts','utf8')
 assert.match(middleware,/pathname === '\/api\/media\/post-video\/upload' && \['GET', 'POST'\]\.includes\(request.method\)/)
 assert.doesNotMatch(middleware,/pathname\.startsWith\('\/api\/media\/post-video/)
 assert.equal((route.match(/requireRequestUser\(request\)/g)||[]).length,2)
 assert.match(route,/rejectInvalidRequestOrigin\(request\)/)
 assert.match(route,/findFirst\(\{where: \{id: key, ownerId: guard.user.id\}, select: publicFields\}\)/)
 assert.match(route,/mediaOrderEnabled: process.env.POST_COMPOSER_MEDIA_ORDER === '1'/)
 assert.match(route,/Vary: 'Cookie, Authorization'/)
 assert.match(route,/const owner = guard.user.id/)
 const delivery=readFileSync('lib/web-post-video-delivery.ts','utf8')
 assert.ok(middleware.includes("request.method === 'GET' && /^\\/api\\/media\\/post-video\\/[0-9a-f]{8}"))
 assert.match(delivery,/resolveRequestAuth\(request\)/)
 assert.match(delivery,/postVideoAccessScope\(asset.ownerId, post, viewer\?\.id/ )
 assert.match(delivery,/Vary: 'Cookie, Authorization'/)
})
