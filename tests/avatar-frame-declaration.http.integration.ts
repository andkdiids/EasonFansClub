import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import sharp from 'sharp'
import { chromium, webkit } from 'playwright'
import { authCookieName, createSessionToken } from '../lib/auth'
import { prisma } from '../lib/prisma'

const origin = 'http://127.0.0.1:3136'
const endpoint = '/api/studio/avatar-frame/submit'
test('creator declaration from editor to review, including a lost response', async () => {
  const db = new URL(process.env.DATABASE_URL!)
  assert.equal(db.hostname,'127.0.0.1')
  assert.equal(db.pathname,'/beethoven_market_qa')
  const png = await sharp(Buffer.from('<svg width="512" height="512"><circle cx="256" cy="256" r="230" fill="none" stroke="blue" stroke-width="12"/></svg>')).png().toBuffer()
  async function user(role: 'USER'|'SUPER_ADMIN') {
    const name = 'frame' + randomUUID().slice(0,8)
    return prisma.user.create({data:{username:name,usernameNormalized:name,nickname:name,passwordHash:'fixture',role,Profile:{create:{displayName:name}}}})
  }
  const admin = await user('SUPER_ADMIN')
  for (const engine of [chromium,webkit]) {
    const owner = await user('USER')
    const browser = await engine.launch()
    const answer = engine === chromium ? '是' : '否'
    try {
      const context = await browser.newContext({viewport:{width:1280,height:850},colorScheme:engine===webkit?'dark':'light'})
      await context.addCookies([{name:authCookieName,value:await createSessionToken(owner),url:origin}])
      const page = await context.newPage()
      page.setDefaultTimeout(60000)
      const button = (name:string) => page.getByRole('button',{name,exact:true})
      // Only replace COS transport. Real draft, submission, session and review routes.
      await page.route('**/api/studio/frame-assets',async route=>{
        const purpose = route.request().postDataBuffer()?.includes('FINAL') ? 'FINAL':'ORIGINAL'
        const asset = await prisma.frameMarketAsset.create({data:{ownerId:owner.id,purpose,storageKey:'qa/'+randomUUID()+'.png',width:512,height:512,sha256:'b'.repeat(64),bytes:png.length}})
        await route.fulfill({json:{asset}})
      })
      let attempts = 0
      await page.route('**'+endpoint,async route=>{
        attempts++
        const response = await route.fetch({timeout:60000})
        assert.equal(response.status(),200,await response.text())
        if(attempts===1) await route.abort()
        else await route.fulfill({response})
      })
      await page.goto(origin+'/studio/avatar-frame?fresh='+randomUUID(),{waitUntil:'domcontentloaded',timeout:90000})
      const title = page.getByLabel('作品名称',{exact:true})
      await title.fill(owner.username!)
      await page.getByLabel('上传主体',{exact:true}).setInputFiles({name:'frame.png',mimeType:'image/png',buffer:png})
      await page.getByLabel(/本人确认对投稿素材/).check()
      await button('确认投稿').click()
      const input = page.getByPlaceholder('请输入：是 / 否')
      await input.waitFor()
      const submit = button('确认并提交')
      for(const bad of ['',' ','AI','是否','是。']){
        await input.fill(bad)
        assert.ok(await submit.isDisabled())
      }
      await input.fill('是')
      await button('返回修改').click()
      assert.equal(await title.inputValue(),owner.username)
      assert.equal(attempts,0)
      if(engine===webkit) await page.setViewportSize({width:360,height:720})
      await button('确认投稿').click()
      assert.equal(await input.inputValue(),'')
      await input.fill(' '+answer+' ')
      await submit.click()
      await button('重试提交审核').click()
      await button('已提交审核').waitFor()
      assert.equal(attempts,2)
      const records = await prisma.frameSubmission.findMany({where:{creatorId:owner.id}})
      assert.equal(records.length,1)
      const [record] = records
      assert.equal(record.aiDeclaration,answer)
      assert.equal(record.status,'PENDING')
      const invalid = await context.request.post(origin+endpoint,{headers:{Origin:origin},data:{
        projectId:record.projectId,expectedVersion:record.version,finalAssetId:record.finalAssetId,copyrightDeclaration:record.copyrightDeclaration,
      }})
      assert.equal((await invalid.json()).code,'AI_DECLARATION_REQUIRED')
      const review = await browser.newContext()
      await review.addCookies([{name:authCookieName,value:await createSessionToken(admin),url:origin}])
      const manager = await review.newPage()
      await manager.route('**/api/studio/frame-assets/**',route=>route.fulfill({contentType:'image/png',body:png}))
      await manager.goto(origin+'/admin/avatar-frame-market',{waitUntil:'domcontentloaded',timeout:90000})
      await manager.locator('article').filter({hasText:record.name}).getByText('AI创作声明：'+answer,{exact:true}).first().waitFor({timeout:60000})
    } finally { await browser.close() }
  }
})
