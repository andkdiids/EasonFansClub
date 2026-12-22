'use client'

import type { CdTier } from '@/lib/angel-gift-cd'
import { createCdMechanicalPlayer } from '@/lib/angel-gift-cd-mechanical-cue'

export type CdAudio = ReturnType<typeof createCdAudio>
export function createCdAudio() {
  let context: AudioContext | null = null
  let volume: GainNode | null = null
  let noise: AudioBuffer | null = null
  let pendingLoad: {serial:number;context:AudioContext;deadline:number} | null=null
  const transport = createCdMechanicalPlayer(() => context && volume ? { context, bus: volume } : null)

  function prepare() {
    try {
      if (!context) {
        const Constructor = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!Constructor) return
        context = new Constructor()
        volume = context.createGain()
        volume.gain.value = .23
        volume.connect(context.destination)
        noise = context.createBuffer(1, context.sampleRate / 2, context.sampleRate)
        const data = noise.getChannelData(0)
        for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1)
      }
      if (context.state === 'suspended') void context.resume().catch(() => {})
    } catch { /* Audio is entirely optional. */ }
  }

  function thump(delay: number, duration: number, frequency: number, amplitude: number) {
    if (!context || !volume || !noise || context.state !== 'running') return
    const now = context.currentTime + delay
    const source = context.createBufferSource()
    const filter = context.createBiquadFilter()
    const envelope = context.createGain()
    source.buffer = noise
    filter.type = 'bandpass'
    filter.frequency.value = frequency
    filter.Q.value = 1.5
    envelope.gain.setValueAtTime(.001, now)
    envelope.gain.exponentialRampToValueAtTime(amplitude, now + .009)
    envelope.gain.exponentialRampToValueAtTime(.001, now + duration)
    source.connect(filter).connect(envelope).connect(volume)
    source.start(now)
    source.stop(now + duration)
    source.onended = () => { source.disconnect(); filter.disconnect(); envelope.disconnect() }
  }

  function tone(frequency: number, end: number, delay: number, duration: number, amplitude: number, kind: OscillatorType = 'sine') {
    if (!context || !volume || context.state !== 'running') return
    const now = context.currentTime + delay
    const oscillator = context.createOscillator()
    const envelope = context.createGain()
    oscillator.type = kind
    oscillator.frequency.setValueAtTime(frequency, now)
    oscillator.frequency.exponentialRampToValueAtTime(end, now + duration)
    envelope.gain.setValueAtTime(.001, now)
    envelope.gain.exponentialRampToValueAtTime(amplitude, now + .03)
    envelope.gain.exponentialRampToValueAtTime(.001, now + duration)
    oscillator.connect(envelope).connect(volume)
    oscillator.start(now)
    oscillator.stop(now + duration)
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect() }
  }

  return {
    prepare,
    acceptedLoad: (serial: number, audible: boolean) => {
      if (audible) prepare()
      return transport.playAccepted(serial, audible)
    },
    beginLoad: (serial:number,audible:boolean,level=1) => {
      pendingLoad=null
      transport.silence()
      if(!audible || !Number.isFinite(level) || level<=0)return
      prepare()
      const c=context
      if(!c||!volume)return
      volume.gain.setValueAtTime(.23*Math.min(1,level),c.currentTime)
      if(c.state==='running'){transport.playAccepted(serial,true);return}
      // The resume request is made inside the original trusted user gesture.
      // A bounded completion must never emit a late cue for a replaced/ejected disc.
      const pending={serial,context:c,deadline:performance.now()+450}
      pendingLoad=pending
      void c.resume().then(()=>{
        if(pendingLoad!==pending)return
        pendingLoad=null
        if(context===c && performance.now()<=pending.deadline && !document.hidden)transport.playAccepted(serial,true)
      }).catch(()=>{if(pendingLoad===pending)pendingLoad=null})
    },
    stopTransport: (serial?:number) => {
      if(serial===undefined||pendingLoad?.serial===serial)pendingLoad=null
      transport.silence(serial)
    },
    flip: () => { thump(0, .065, 1330, .24); tone(190, 120, .01, .07, .09, 'triangle') },
    extract: () => { thump(0, .19, 950, .21); tone(170, 260, 0, .27, .10) },
    open: () => { thump(0, .11, 1500, .25); thump(.09, .09, 900, .15) },
    spin: () => { tone(150, 330, 0, .62, .13); tone(285, 680, .14, .62, .085) },
    reveal: (tier: CdTier) => {
      const notes = tier === 'gold' ? [196, 293.66, 392, 493.88, 587.33, 783.99] : tier === 'purple' ? [261.63, 311.13, 466.16, 622.25] : tier === 'blue' ? [293.66, 440, 587.33] : [392, 523.25]
      const duration = tier === 'gold' ? 1.05 : .58
      notes.forEach((note, index) => tone(note, note * 1.007, index * .072, duration, .11))
      if (tier !== 'white') tone(1100, 370, .09, .28, .065)
      if (tier === 'gold') tone(74, 49, 0, .62, .22)
    },
    close: () => { pendingLoad=null; transport.reset(); if (context) void context.close().catch(() => {}); context = null; noise = null; volume = null },
  }
}
