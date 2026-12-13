'use client'

import { useRef, useState } from 'react'
import { MusicCover } from '@/components/music/MusicCover'
import { RatingAlbumShelf, type ShelfAlbum } from './RatingAlbumShelf'
import styles from './RatingAlbumShelf.module.css'

export function RatingAlbumQuickView({ album, coverUrl, fallbackCoverUrl, title }: Readonly<{
  album: ShelfAlbum
  coverUrl: string | null
  fallbackCoverUrl?: string | null
  title: string
}>) {
  const control = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [active, setActive] = useState(false)
  return <>
    <button type="button" data-rating-interactive className={styles.quickTrigger} ref={control}
      aria-label={'打开《' + album.title + '》唱片盒'} aria-haspopup="dialog"
      onClick={() => { setActive(true); if (!dialog.current?.open) dialog.current?.showModal() }}>
      <MusicCover src={coverUrl} fallbackSrc={fallbackCoverUrl} alt={title + '封面'} sizes="56px" variant="thumb-sm" className="aspect-square w-full rounded-lg" />
    </button>
    <dialog ref={dialog} className={styles.quickDialog} aria-label={'《' + album.title + '》唱片盒'}
      onClose={() => { setActive(false); control.current?.focus({ preventScroll: true }) }}
      onClick={(event) => { if (event.target === event.currentTarget) dialog.current?.close() }}>
      {active ? <RatingAlbumShelf albums={[album]} initialOpen onDismiss={() => dialog.current?.close()} /> : null}
    </dialog>
  </>
}
