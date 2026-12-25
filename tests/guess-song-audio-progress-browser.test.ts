import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import test from 'node:test'
import { chromium } from 'playwright'
import ts from 'typescript'

function toneWav(seconds: number) {
  const sampleRate = 16000
  const count = sampleRate * seconds
  const wav = Buffer.alloc(44 + count * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(sampleRate, 24)
  wav.writeUInt32LE(sampleRate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(count * 2, 40)
  for (let i = 0; i < count; i++) wav.writeInt16LE(Math.round(5000 * Math.sin(2 * Math.PI * 440 * i / sampleRate)), 44 + i * 2)
  return wav
}

test('real Chromium media progress stays idle before the first audio bytes', { skip: process.env.GUESS_SONG_BROWSER_QA !== '1' }, async () => {
  const game = await readFile('app/entertainment/guess-song/GuessSongGame.tsx', 'utf8')
  const start = game.indexOf('      let lastMediaTime = 0')
  const end = game.indexOf("      audio.addEventListener('ended'", start)
  assert.ok(start >= 0 && end > start)
  const source = ts.transpileModule(game.slice(start, end), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText
  const wav = toneWav(6)
  const delayMs = process.env.GUESS_SONG_QA_SLOW_DELIVERY === '1' ? 31_000 : 1_000
  let receivedAudioRequest = false
  const gate: { open?: () => void } = {}
  const permit = new Promise<void>(resolve => { gate.open = resolve })
  const server = createServer(async (request, response) => {
    if (request.url === '/clip.wav') {
      receivedAudioRequest = true
      await permit
      if (response.destroyed) return
      response.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length, 'Cache-Control': 'no-store' })
      response.end(wav)
      return
    }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    response.end('<button id="play">Play</button><output id="state">unstarted</output><script>' +
      'document.querySelector("#play").onclick = () => {' +
      'const startTime = performance.now(); const state = document.querySelector("#state"); state.textContent = "loading";' +
      'const audio = new Audio(); const generation = 1; const audioRef = {current: audio}; const audioGenerationRef = {current: generation};' +
      'const data = {durationSeconds: 6}; let loading = true; const setAudioBuffering = () => {}; const setAudioLoading = (value) => {loading = value;};' +
      'const preparation = null; const playRegistered = true; const setBufferHold = () => {};' +
      'const setElapsedSeconds = (n) => {state.dataset.mediaTime = n;};' +
      'const setPlaying = (active) => {state.textContent = active ? "playing" : loading ? "loading" : "stopped"; if (active) state.dataset.elapsed = performance.now() - startTime;};' +
      source +
      'audio.src = "/clip.wav"; void audio.play().catch(e => state.textContent = e.name);' +
      '};</script>')
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  try {
    const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch())
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Missing loopback port')
      const page = await browser.newPage()
      await page.goto('http://127.0.0.1:' + address.port)
      await page.getByRole('button', { name: 'Play' }).click()
      for (let i = 0; i < 50 && !receivedAudioRequest; i++) await new Promise(resolve => setTimeout(resolve, 30))
      assert.equal(receivedAudioRequest, true)
      await new Promise(resolve => setTimeout(resolve, delayMs))
      const state = page.locator('#state')
      assert.equal(await state.textContent(), 'loading')
      assert.equal(await state.getAttribute('data-elapsed'), null)
      gate.open?.()
      await page.waitForFunction(() => document.querySelector('#state')?.textContent === 'playing')
      const actual = Number(await state.getAttribute('data-elapsed'))
      const mediaTime = Number(await state.getAttribute('data-media-time'))
      assert.ok(actual >= delayMs)
      assert.ok(mediaTime > 0)
      console.info('LISTEN_BROWSER_PLAYBACK', { delayedFirstBytesMs: delayMs, firstMotionMs: Math.round(actual), mediaTime })
    } finally {
      await browser.close()
    }
  } finally {
    gate.open?.()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})
