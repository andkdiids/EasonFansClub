'use client'

import { useState } from 'react'
import { StickerAdminManager } from '@/components/StickerAdminManager'
import { AdminStickerPackLifecycle } from '@/components/AdminStickerPackLifecycle'

export function AdminStickersTabs() {
  const [section, setSection] = useState<'packs' | 'items'>('packs')
  return (
    <div className="space-y-3">
      <div className="flex gap-2" aria-label="表情管理范围">
        <button type="button" aria-pressed={section === 'packs'} onClick={() => setSection('packs')}
          className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-semibold aria-pressed:bg-brand-700 aria-pressed:text-white">合集管理</button>
        <button type="button" aria-pressed={section === 'items'} onClick={() => setSection('items')}
          className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-semibold aria-pressed:bg-brand-700 aria-pressed:text-white">单个表情</button>
      </div>
      {section === 'packs' ? <AdminStickerPackLifecycle /> : <StickerAdminManager />}
    </div>
  )
}
