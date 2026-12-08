import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'

test('mobile picker multipart can recover a missing part and preserve nine selected files', {
  skip: process.env.CONTENT_IMAGE_MOBILE_BROWSER_QA !== '1', timeout: 90000,
}, async () => {
  const require = createRequire(join(process.cwd(), 'package.json'))
  const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild')
  const bundle = (await esbuild.build({
    stdin: { loader: 'ts', resolveDir: process.cwd(), contents: `
      import { uploadContentImage } from './lib/content-image-browser'
      document.querySelector('input').onchange = async (event) => {
        const input = event.currentTarget
        const files = Array.from(input.files)
        input.value = ''
        try {
          for (const file of files) await uploadContentImage(file, undefined, { onTransferProgress() {} })
          document.querySelector('output').value = 'ok:' + files.length
        } catch (error) { document.querySelector('output').value = String(error) }
      }`,
    }, bundle: true, write: false, alias: { '@': process.cwd() },
  })).outputFiles[0].text

  const image = sharp({ create: { width: 22, height: 33, channels: 3, background: '#2772aa' } })
  const png = await image.clone().png().toBuffer()
  const jpeg = await image.clone().jpeg().toBuffer()
  const webp = await image.clone().webp().toBuffer()
  const variants = [{ mimeType: 'image/png', ext: 'png', buffer: png }, { mimeType: 'image/jpeg', ext: 'jpg', buffer: jpeg }, { mimeType: 'image/webp', ext: 'webp', buffer: webp }]
  const files = Array.from({ length: 9 }, (_, index) => {
    const { ext, ...variant } = variants[index % variants.length]
    return { name: 'fixture-' + index + '.' + ext, ...variant }
  })
  const parts: Array<{ name: string; type: string; body: Buffer }> = []
  let requests = 0
  const server = createServer(async (req, res) => {
    if (req.url === '/bundle.js') { res.setHeader('Content-Type', 'application/javascript'); res.end(bundle); return }
    if (req.url !== '/api/uploads/content-image') {
      res.setHeader('Content-Type', 'text/html')
      res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><input type="file" multiple><output></output><script src="/bundle.js"></script>')
      return
    }
    requests += 1
    res.setHeader('Content-Type', 'application/json')
    try {
      const chunks: Buffer[] = []
      for await (const data of req) chunks.push(Buffer.from(data))
      const body = new Uint8Array(Buffer.concat(chunks))
      const post = new Request('http://localhost/upload', { method: 'POST', headers: { 'Content-Type': req.headers['content-type'] || '' }, body })
      const f = (await post.formData()).get('file')
      if (!(f instanceof File)) throw new Error('missing parsed file')
      parts.push({ name: f.name, type: f.type, body: Buffer.from(await f.arrayBuffer()) })
      // Model the definitive pre-storage rejection seen in the real recording.
      if (requests === 1) { res.statusCode = 400; res.end(JSON.stringify({ code: 'FILE_REQUIRED' })); return }
      res.end(JSON.stringify({ url: '/fixture/' + requests }))
    } catch {
      res.statusCode = 500
      res.end(JSON.stringify({ code: 'UPLOAD_FAILED' }))
    }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  try {
    for (const engine of [chromium, webkit]) {
      const browser = await engine.launch()
      try {
        requests = 0
        parts.length = 0
        const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
        await page.goto(base)
        await page.locator('input').setInputFiles(files)
        await page.getByText('ok:9').waitFor()
        assert.equal(requests, 10)
        assert.deepEqual(parts, [files[0], ...files].map(f => ({ name: f.name, type: f.mimeType, body: f.buffer })))
      } finally { await browser.close() }
    }
  } finally { await new Promise<void>(resolve => server.close(() => resolve())) }
})
