import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const game = readFileSync('app/entertainment/guess-song/GuessSongGame.tsx', 'utf8')

test('switching questions resets audio state and ignores stale audio errors', () => {
  assert.match(game, /const \[audioLoading, setAudioLoading\] = useState\(false\)/)
  assert.match(game, /const \[audioError, setAudioError\] = useState\(''\)/)
  assert.match(game, /audioGenerationRef\.current \+= 1/)
  assert.match(game, /audioRef\.current = null[\s\S]*audio\.removeAttribute\('src'\)[\s\S]*audio\.load\(\)/)
  assert.match(game, /setAudioError\(''\)[\s\S]*setAnswerResult\(null\)/)
  assert.match(
    game,
    /audio\.addEventListener\('error', \(\) => \{[\s\S]*audioRef\.current !== audio \|\| generation !== audioGenerationRef\.current[\s\S]*setAudioError\(/,
  )
})

test('each requested clip gets a fresh src and load without auto-playing the next question', () => {
  assert.match(game, /const audio = new Audio\(\)/)
  assert.match(game, /audio\.src = pinCurrentDocumentAudioURL\(data\.audioUrl\)[\s\S]*audio\.load\(\)[\s\S]*await audio\.play\(\)/)

  const continueGame = game.slice(
    game.indexOf('const continueGame = useCallback'),
    game.indexOf('function requestExit()'),
  )
  assert.match(continueGame, /stopAudio\(\)/)
  assert.match(continueGame, /setAudioError\(''\)/)
  assert.doesNotMatch(continueGame, /\.play\(/)
})

test('correct answer advances after one second while the next question never auto plays', () => {
  assert.match(game, /if \(!answerResult\?\.correct \|\| !nextSession\) return/)
  assert.match(game, /window\.setTimeout\(continueGame, 1000\)/)
  const continueGame = game.slice(game.indexOf('const continueGame = useCallback'), game.indexOf('function requestExit()'))
  assert.doesNotMatch(continueGame, /toggleAudio|requestFreshAudio|\.play\(/)
})

test('cassette playback reuses the active audio for pause and resume', () => {
  const toggleAudio = game.slice(game.indexOf('async function toggleAudio()'), game.indexOf('async function submitAnswer'))
  assert.match(toggleAudio, /audio && !audio\.ended/)
  assert.match(toggleAudio, /if \(audio\.paused\)/)
  assert.match(toggleAudio, /await audio\.play\(\)/)
  assert.match(toggleAudio, /audio\.pause\(\)/)
})

test('cassette motion waits for real media progress and freezes on buffering', () => {
  const start = game.indexOf('      let lastMediaTime = 0')
  const end = game.indexOf("      audio.addEventListener('ended'", start)
  const listeners = new Map<string, () => void>()
  const audio = {
    currentTime: 0, readyState: 4, paused: false, seeking: false, ended: false,
    addEventListener: (event: string, handler: () => void) => listeners.set(event, handler),
  }
  const ref = { current: audio as typeof audio | null }
  const generationRef = { current: 1 }
  const state = { loading: true, playing: false, buffering: false, time: 0 }
  assert.ok(start >= 0 && end > start, 'native playback handlers are present')
  const args = 'audio, audioRef, generation, audioGenerationRef, data, setElapsedSeconds, setAudioLoading, setAudioBuffering, setPlaying, playRegistered, setBufferHold'
  const runnable = ts.transpileModule('function attach(' + args + ') { const preparation = null;\n' + game.slice(start, end) + '\n}', {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
  const attach = new Function(runnable + '; return attach;')()
  attach(audio, ref, 1, generationRef, { durationSeconds: 8 },
    (value: number) => { state.time = value },
    (value: boolean) => { state.loading = value },
    (value: boolean) => { state.buffering = value },
    (value: boolean) => { state.playing = value }, false, () => undefined)
  const fire = (event: string) => listeners.get(event)?.()
  fire('playing')
  fire('timeupdate')
  assert.equal(state.loading, true)
  assert.equal(state.playing, false)
  audio.currentTime = 0.2
  fire('timeupdate')
  assert.deepEqual(state, { loading: false, playing: true, buffering: false, time: 0.2 })
  fire('waiting')
  assert.equal(state.playing, false)
  assert.equal(state.buffering, true)
  fire('timeupdate')
  assert.equal(state.playing, false)
  audio.currentTime = 0.4
  fire('timeupdate')
  assert.deepEqual(state, { loading: false, playing: true, buffering: false, time: 0.4 })
  audio.paused = true
  fire('pause')
  fire('waiting')
  assert.equal(state.buffering, false)
  assert.equal(state.playing, false)
  generationRef.current++
  audio.paused = false
  audio.currentTime = 0.8
  fire('timeupdate')
  assert.equal(state.time, 0.4)
  assert.equal(state.playing, false)
})
