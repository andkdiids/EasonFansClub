/** Original transport Foley; no external samples. */
export const mechanicalDuration = 2.05
export function renderMechanicalCue(rate: number) {
  if (!Number.isFinite(rate) || rate < 8000 || rate > 192000) throw new RangeError('Invalid sample rate')
  const pcm = new Float32Array(Math.ceil(rate * mechanicalDuration))
  const sine = (p: number) => Math.sin(2 * Math.PI * p)
  const hit = (d: number, decay: number) => d < 0 ? 0 : Math.min(1, d * 1700) * Math.exp(-d * decay)
  const ramp = (v: number) => { const t = Math.max(0, Math.min(1, v)); return t * t * (3 - 2 * t) }
  const filter = 1 - Math.exp(-2 * Math.PI * 780 / rate)
  let seed = 0x7e2f3f12, low = 0, phase = 0
  for (let i = 0; i < pcm.length; i++) {
    const t = i / rate
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5
    const noise = (seed >>> 0) / 2147483648 - 1
    low += (noise - low) * filter
    const crisp = noise - low
    const clack = hit(t - .009, 112) * (.33 * crisp + .095 * sine(392 * t))
    const seat = hit(t - .087, 112) * (.14 * crisp + .058 * sine(631 * t))
    const sled = hit(t - .135, 23) * .033 * low
    const m = Math.max(0, t - .15)
    phase += (92 + 67 * (1 - Math.exp(-m * 3.5))) / rate
    const envelope = ramp(m / .29) * ramp((mechanicalDuration - .024 - t) / .67)
    const motor = envelope * (.013 * sine(phase) + .0055 * sine(2 * phase) + .0028 * sine(3 * phase) + .014 * low) * (.88 + .12 * sine(25 * m))
    pcm[i] = clack + seat + sled + motor
  }
  return pcm
}

type CueOutput = { context: AudioContext; bus: AudioNode }
type Active = { serial: number; source: AudioBufferSourceNode; gain: GainNode; context: AudioContext; end: number }

/** Uses existing SFX output only. No context creation, resume, song IO, delayed playback, or quota timers. */
export function createCdMechanicalPlayer(output: () => CueOutput | null) {
  let active: Active | null = null
  let cached: AudioBuffer | null = null
  let cachedContext: AudioContext | null = null
  let lastAttempt = -1
  function silence(serial?: number) {
    const previous = active
    if (!previous || serial !== undefined && previous.serial !== serial) return
    active = null
    const now = previous.context.currentTime
    try {
      const fadeEnd = Math.min(now + .042, previous.end)
      const p = previous.gain.gain
      if (fadeEnd > now && previous.context.state === 'running') {
        if (typeof p.cancelAndHoldAtTime === 'function') p.cancelAndHoldAtTime(now)
        else { p.cancelScheduledValues(now); p.setValueAtTime(p.value, now) }
        p.linearRampToValueAtTime(0, fadeEnd)
        previous.source.stop(fadeEnd)
      } else previous.source.stop(now)
    } catch { /* Already stopped, or its audio context was disposed. */ }
  }
  function playAccepted(serial: number, enabled: boolean) {
    if (!Number.isSafeInteger(serial) || serial < 0 || serial <= lastAttempt) return false
    lastAttempt = serial
    silence()
    if (!enabled || typeof document !== 'undefined' && document.hidden) return false
    const ready = output()
    if (!ready || ready.context.state !== 'running') return false
    const { context, bus } = ready
    try {
      if (!cached || cachedContext !== context) {
        const samples = renderMechanicalCue(context.sampleRate)
        cached = context.createBuffer(1, samples.length, context.sampleRate)
        cached.getChannelData(0).set(samples)
        cachedContext = context
      }
      const source = context.createBufferSource()
      const gain = context.createGain()
      gain.gain.value = 1.65
      source.buffer = cached
      source.connect(gain).connect(bus)
      const cue = { serial, source, gain, context, end: context.currentTime + mechanicalDuration }
      source.onended = () => { source.disconnect(); gain.disconnect(); if (active === cue) active = null }
      active = cue
      try { source.start() } catch {
        if (active === cue) active = null
        source.disconnect(); gain.disconnect()
        return false
      }
      return true
    } catch { return false }
  }
  return { playAccepted, silence, reset: () => { silence(); cached = null; cachedContext = null } }
}
