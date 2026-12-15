import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const face = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#3346a5"/><circle cx="40" cy="36" r="22" fill="#e5adc0"/></svg>'
const art = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><path fill="#fe02d0" d="M49 1h22v20H49zM1 49h24v22H1zM95 49h24v22H95zM49 99h22v20H49z"/><ellipse fill="none" stroke="#4ee26a" stroke-width="4" cx="60" cy="60" rx="48" ry="48"/></svg>'
const base = { ...(process.env.AVATAR_FX_QA === '1' ? { effects: {enabled:true,effects:[{type:'COIN_RISE'},{type:'STAR_TWINKLE'}]} } : {}), frameId: 'same-art', name: 'QA asymmetrical', imageUrl: '/qa-frame.svg', avatarScale: .9, frameScale: 1, avatarOffsetX: 1, avatarOffsetY: -2 }
const oversize = { ...base, frameId: 'extreme', avatarScale: .3, frameScale: 2, avatarOffsetX: -35, avatarOffsetY: 40 }
const records = {
  7201: base, 7202: base, 7203: oversize, 7204: base, 7205: oversize,
}
const program = [
  "import {createRoot} from 'react-dom/client'",
  "import {PostRepliesSection} from './components/PostRepliesSection'",
  "import {ForumDiscoveryDetailTopbar} from './components/ForumDiscoveryDetailTopbar'",
  "import {SafeAvatar} from './components/SafeAvatar'",
  "import {UserAvatar} from './components/UserAvatar'",
  "import {AvatarFramePreview} from './components/avatar/AvatarFramePreview'",
  "import {UserDisplayName} from './components/UserDisplayName'",
  'const base = ' + JSON.stringify(base),
  'const oversize = ' + JSON.stringify(oversize),
  "const u=(uid)=>({id:'u'+uid,uid,nickname:'Fixture '+uid,level:1,avatarUrl:'/qa-face.svg'})",
  "const row=(id,uid,parentId,floorNumber)=>({id,author:u(uid),parentId,floorNumber,likeCount:0,isPinned:false,liked:false,mentions:[],createdAt:'2026-12-01T08:00:00Z',content:'sample '+id})",
  "const rows=[row('root',7202,null,1),row('child',7203,'root',null),row('grandchild',7204,'child',null),row('bare',7299,null,2)]",
  "const ref=<div className='profile-v2-avatar' style={{width:80,height:80}}><SafeAvatar src='/qa-face.svg' uid={7201} name='Profile reference' className='profile-v2-avatar-image' /></div>",
  "const slot=(name,css,uid,outset)=><span data-compact={name} className={css}><UserAvatar user={u(uid)} frameOutset={outset}/></span>",
  "const detail=<><ForumDiscoveryDetailTopbar author={<><a className='post-detail-author-avatar' href='/user/07201'><SafeAvatar src='/qa-face.svg' uid={7201} name='Post author' className='post-detail-author-avatar-image h-full w-full' frameOutset={4}/></a><UserDisplayName name='Post author' className='post-detail-author-name' compact /></>}/><main className='forum-discovery-detail-shell p-5'><PostRepliesSection postId='p' postAuthorId='u7201' initialReplies={rows} initialReplyCount={rows.length} currentUserId='me' canInteract={true} canManageReplies={true} sort='floor' direction='asc' pagination={{page:1,pageSize:20,total:rows.length,totalPages:1}}/></main></>",
  "const surfaces=<main style={{padding:30,display:'grid',gap:22,justifyItems:'start'}}><div className='app-topbar-user-trigger' >{slot('topbar','app-topbar-avatar',7201,6)}</div>{slot('sidebar','sidebar-avatar',7205,5)}<AvatarFramePreview frameImageUrl='/qa-frame.svg' frameName='Regular preview' avatarUrl='/qa-face.svg' placement={base} size={110}/><AvatarFramePreview frameImageUrl='/qa-frame.svg' frameName='Extreme preview' avatarUrl='/qa-face.svg' placement={oversize} size={110}/>{ref}<div className='home-secondary-columns'><div className='home-entertainment-player-cell home-entertainment-score-cell'><span className='home-entertainment-score-avatar home-entertainment-score-avatar-slot avatar-frame-fit-slot'><SafeAvatar src='/qa-face.svg' uid={7205} name='Home rank' frameOutset={3} className='home-entertainment-score-avatar-image h-full w-full'/></span><a className='home-entertainment-score-name'>Rank name</a></div></div></main>",
  "createRoot(document.getElementById('root')).render(location.hash==='#surfaces'?surfaces:detail)",
].join('\n')

test('post and shared frame canvases keep the face fixed and show irregular art without clipping', {
  skip: process.env.AVATAR_FRAME_GLOBAL_QA !== '1', timeout: 120_000,
}, async () => {
  const [code, css] = await Promise.all([buildFixtureBundle(program), productionCss()])
  const evidence = process.env.ECFC_AVATAR_FRAME_EVIDENCE
  if (evidence) await mkdir(evidence, { recursive: true })
  for (const [engine, width, theme] of [[chromium, 1280, 'light'], [chromium, 320, 'midnight'], [webkit, 390, 'light']] as const) {
    const browser = await engine.launch()
    try {
      const c = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2 })
      await serveShell(c, css + '\n.app-topbar-user-trigger{display:block!important}\n' + code.css)
      await c.addInitScript((v) => { document.addEventListener('DOMContentLoaded', () => { document.documentElement.dataset.theme = v }) }, theme)
      await c.route('**/api/avatar-frames/equipped?*', (route) => route.fulfill({ json: { frames: records } }))
      await c.route('**/qa-face.svg*', (route) => route.fulfill({ contentType: 'image/svg+xml', body: face }))
      await c.route('**/qa-frame.svg*', (route) => route.fulfill({ contentType: 'image/svg+xml', body: art }))
      const page = await c.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({ content: code.js })
      const avatarSlots = [
        { slot: '.post-detail-author-avatar', diameter: 34, outset: 4 },
        { slot: '#reply-root .avatar-frame-fit-slot', diameter: 32, outset: 4 },
        { slot: '#reply-child .avatar-frame-fit-slot', diameter: 24, outset: 4 },
        { slot: '#reply-grandchild .avatar-frame-fit-slot', diameter: 24, outset: 4 },
      ]
      for (const row of avatarSlots) {
        const slot = page.locator(row.slot).first()
        const layer = slot.locator('.avatar-frame-layer')
        await layer.waitFor()
        await slot.scrollIntoViewIfNeeded()
        const box = await layer.evaluate(el => {
          const avatar = el.previousElementSibling as HTMLElement
          const slot = el.parentElement?.parentElement as HTMLElement
          const f = el.getBoundingClientRect(), a = avatar.getBoundingClientRect(), s = slot.getBoundingClientRect()
          return { face: a.width, faceHeight: a.height, dx: a.x-s.x, dy:a.y-s.y, frame:f.width, clip:getComputedStyle(slot).overflow,
            inset: Math.max(s.left-f.left,s.top-f.top,f.right-s.right,f.bottom-s.bottom),
            frameRadius:getComputedStyle(el.firstElementChild as HTMLElement).borderRadius,
            hit:getComputedStyle(el).pointerEvents }
        })
        assert.equal(box.face, row.diameter, row.slot)
        assert.equal(box.faceHeight, row.diameter, row.slot)
        assert.ok(Math.abs(box.dx) < .5 && Math.abs(box.dy) < .5, row.slot)
        assert.equal(box.clip, 'visible')
        assert.ok(box.frame > box.face && box.inset <= row.outset + .5, JSON.stringify(box))
        assert.equal(box.frameRadius, '0px')
        assert.equal(box.hit, 'none')
      }
      assert.equal(await page.locator('#reply-bare .avatar-frame-layer').count(), 0)
      const header = page.locator('.post-detail-author-bar')
      assert.equal(await page.locator('.post-detail-author-identity').evaluate(el => getComputedStyle(el).overflow), 'visible')
      assert.equal(await page.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
      await page.waitForFunction(() => Array.from(document.querySelectorAll<HTMLImageElement>('.avatar-frame-layer img')).every(img => img.complete && img.naturalWidth))
      const after = await header.screenshot()
      const comments = page.locator('#reply-root')
      const afterComments = await comments.screenshot()
      // Compare the same React fixture/image with the former avatar ancestor clipping enabled.
      const style = await page.addStyleTag({ content: '.post-detail-author-identity,.post-detail-author-avatar,.avatar-frame-fit-slot{overflow:hidden!important}' })
      const before = await header.screenshot()
      const beforeComments = await comments.screenshot()
      const pixels = async (image: Buffer) => {
        const { data, info } = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject:true })
        let marked = 0
        for (let i=0;i<data.length;i+=info.channels) if (data[i]>245 && data[i+1]<12 && data[i+2]>190) marked++
        return marked
      }
      assert.ok(await pixels(after) > await pixels(before), 'the screenshot must reveal formerly clipped author frame pixels')
      assert.ok(await pixels(afterComments) > await pixels(beforeComments), 'the screenshot must reveal formerly clipped reply frame pixels')
      if (evidence) {
        await header.screenshot({ path: join(evidence, 'author-' + width + '-before-clip.png') })
        await page.locator('#reply-root').screenshot({ path: join(evidence, 'comments-' + width + '-before-clip.png') })
      }
      await style.evaluate(node => node.parentNode?.removeChild(node))
      if (evidence) {
        await header.screenshot({ path: join(evidence, 'author-' + width + '-after.png') })
        await page.locator('#reply-root').screenshot({ path: join(evidence, 'comments-' + width + '-after.png') })
      }
      await page.goto('http://post-qa.test/#surfaces')
      // A hash-only navigation keeps the previous entry; reload to exercise a fresh mount.
      await page.reload()
      await page.addScriptTag({ content: code.js })
      const navFrames = page.locator('[data-compact] .avatar-frame-layer')
      await navFrames.last().waitFor()
      for (const [i, diameter] of [32,34].entries()) {
        const measured = await navFrames.nth(i).evaluate(el => {
          const s = el.previousElementSibling!.getBoundingClientRect(), host = el.parentElement!.getBoundingClientRect()
          return [s.width,s.height,s.x-host.x,s.y-host.y]
        })
        assert.deepEqual(measured, [diameter,diameter,0,0])
      }
      const home = await page.locator('.home-entertainment-score-avatar-slot .avatar-frame-layer').evaluate(el => {
        const avatar = el.previousElementSibling!.getBoundingClientRect(), layer = el.getBoundingClientRect()
        const slot = el.parentElement!.parentElement!, cell = slot.parentElement!, name = cell.querySelector('a')!.getBoundingClientRect()
        return { size: avatar.width, frame: layer.width, slotClip: getComputedStyle(slot).overflow, cellClip: getComputedStyle(cell).overflow, noOverlap: layer.right <= name.left }
      })
      assert.deepEqual(home, {size:20,frame:26,slotClip:'visible',cellClip:'visible',noOverlap:true})
      const previews = await page.locator('[data-avatar-frame-preview]').evaluateAll(nodes => nodes.map(el => {
        const a=el.firstElementChild!.getBoundingClientRect(), f=el.lastElementChild!.getBoundingClientRect(), b=el.getBoundingClientRect()
        return { face:a.width,center:a.x+a.width/2-b.x,frame:f.width,within:f.left>=b.left-.1&&f.top>=b.top-.1&&f.right<=b.right+.1&&f.bottom<=b.bottom+.1 }
      }))
      assert.ok(previews[0].frame > previews[0].face)
      assert.ok(previews[0].within && previews[1].within)
      assert.equal(previews[0].face, previews[1].face)
      assert.equal(previews[0].center, 55)
      assert.equal(previews[1].center, 55)
      const profile = await page.locator('.profile-v2-avatar .avatar-frame-layer').evaluate(el => ({ frame: el.getBoundingClientRect().width, face: el.previousElementSibling!.getBoundingClientRect().width }))
      assert.ok(Math.abs(profile.frame - profile.face / .9) < 1, JSON.stringify(profile))
      await page.waitForFunction(() => Array.from(document.querySelectorAll<HTMLImageElement>('.avatar-frame-layer img')).every(img => img.complete && img.naturalWidth))
      if (process.env.AVATAR_FX_QA === '1') {
        await page.locator('.profile-v2-avatar .avatar-effect-coin-rise').first().waitFor()
        await page.locator('.app-topbar-avatar .avatar-effect-coin-rise').first().waitFor()
        assert.equal(await page.locator('.app-topbar-avatar .avatar-frame-effects').getAttribute('data-scene'),'header')
        await page.emulateMedia({ reducedMotion:'reduce' })
        await page.waitForFunction(()=>!document.querySelector('.profile-v2-avatar .avatar-frame-effects')?.getAnimations({subtree:true}).length)
        await page.emulateMedia({ reducedMotion:'no-preference' })
        await page.waitForFunction(()=>document.querySelector('.profile-v2-avatar .avatar-frame-effects')!.getAnimations({subtree:true}).length > 0)
      }
      if (evidence) await page.locator('main').screenshot({ path: join(evidence, 'nav-preview-profile-' + width + '.png') })
      await c.close()
    } finally { await browser.close() }
  }
})
