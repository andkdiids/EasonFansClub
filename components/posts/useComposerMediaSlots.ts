import {useCallback, useRef, useState} from 'react'
import type {ComposerMediaOrder} from '@/lib/composer-media-order'

type Kind = 'I' | 'V'
type Slot = {key: string; kind?: Kind; value?: string}
type Admission = {slot: string; kind: Kind; file: File}

export function projectComposerSlots(slots: readonly Slot[], images: readonly string[], videos: readonly string[]) {
  const remaining = {I: [...images], V: [...videos]}
  const used = new Set<string>()
  const arranged: Required<Slot>[] = []
  for (const slot of slots) {
    if (!slot.kind || !slot.value || used.has(slot.key)) continue
    const index = remaining[slot.kind].indexOf(slot.value)
    if (index < 0) continue
    remaining[slot.kind].splice(index, 1)
    used.add(slot.key)
    arranged.push(slot as Required<Slot>)
  }
  const exact = remaining.I.length === 0 && remaining.V.length === 0
  for (const kind of ['I', 'V'] as const) remaining[kind].forEach((value, index) => {
    arranged.push({key: 'legacy:' + kind + ':' + index + ':' + value, kind, value})
  })
  const ordered = {imageUrls: arranged.filter(slot => slot.kind === 'I').map(slot => slot.value),
    videoAssetIds: arranged.filter(slot => slot.kind === 'V').map(slot => slot.value),
    mediaOrder: {version: 1, kinds: arranged.map(slot => slot.kind).join('')} as ComposerMediaOrder}
  return {arranged, exact, ordered}
}

export function useComposerMediaSlots(initialExistingIds: readonly string[] = []) {
  const [slots, setSlots] = useState<Slot[]>(() => initialExistingIds.map((id,index)=>({key:'slot-'+(index+1),kind:'I',value:id})))
  const serial = useRef(initialExistingIds.length)
  const videosByFile = useRef(new WeakMap<File, string>())
  const key = useCallback(() => 'slot-' + ++serial.current, [])
  function start(count: number) {
    const list = Array.from({length: count}, key)
    setSlots(previous => [...previous, ...list.map(key => ({key}))])
    return list
  }
  function admit(selected: readonly string[], admitted: readonly Admission[]) {
    const kinds = new Map(admitted.map(item => [item.slot, item.kind]))
    const keys = new Set(selected)
    for (const item of admitted) if (item.kind === 'V') videosByFile.current.set(item.file, item.slot)
    setSlots(previous => previous.flatMap(slot => {
      if (!keys.has(slot.key)) return [slot]
      const kind = kinds.get(slot.key)
      return kind ? [{...slot, kind}] : []
    }))
  }
  function settle(key: string, kind: Kind, value: string | null) {
    setSlots(previous => previous.flatMap(slot => slot.key !== key || slot.kind !== kind
      ? [slot] : value === null ? [] : [{...slot, value}]))
  }
  function settleVideo(file: File, id: string | null, replaces?: string) {
    if (replaces && id) {
      replace('V', replaces, id)
      return
    }
    const token = videosByFile.current.get(file)
    if (token) settle(token, 'V', id)
  }
  function replace(kind: Kind, previousValue: string, value: string) {
    setSlots(previous => previous.map(slot => slot.kind === kind && slot.value === previousValue ? {...slot, value} : slot))
  }
  function discard(kind: Kind, value: string) {
    setSlots(previous => previous.filter(slot => slot.kind !== kind || slot.value !== value))
  }
  const restore = useCallback((images: readonly string[], videos: readonly string[], order?: ComposerMediaOrder) => {
    videosByFile.current = new WeakMap()
    let i = 0, v = 0
    const kinds = order?.kinds ?? 'I'.repeat(images.length) + 'V'.repeat(videos.length)
    setSlots([...kinds].map((k): Slot => k === 'I' ? {key: key(), kind: 'I', value: images[i++]} : {key: key(), kind: 'V', value: videos[v++]}))
  }, [key])
  function reorderImages(urls: readonly string[], exclude: ReadonlySet<string> = new Set()) {
    setSlots(previous => {
      const eligible = (slot:Slot) => slot.kind === 'I' && Boolean(slot.value && !exclude.has(slot.value))
      const available = previous.filter(eligible)
      if (available.length !== urls.length) return previous
      const ordered: Slot[] = []
      for (const url of urls) {
        const index = available.findIndex(slot => slot.value === url)
        if (index < 0) return previous
        ordered.push(available.splice(index, 1)[0])
      }
      let index = 0
      return previous.map(slot => eligible(slot) ? ordered[index++] : slot)
    })
  }
  function restoreExisting(id: string) {
    const stableKey = key()
    setSlots(previous => previous.some(slot=>slot.kind === 'I' && slot.value === id) ? previous : [...previous,{key:stableKey,kind:'I',value:id}])
  }
  function move(from: string, to: string) {
    setSlots(previous => {
      const i = previous.findIndex(slot => slot.key === from), j = previous.findIndex(slot => slot.key === to)
      if (i < 0 || j < 0) return previous
      const next = [...previous]
      const moving = next.splice(i, 1)[0]
      next.splice(j, 0, moving)
      return next
    })
  }
  return {slots, start, admit, settle, settleVideo, replace, discard, restore, restoreExisting, reorderImages, move}
}
