import { SafeAvatar } from '@/components/SafeAvatar'
import type { AvatarFramePublicInfo } from '@/lib/avatar-frame'

export const FRAME_MARKET_CARD = 'flex min-w-0 flex-col gap-1.5 rounded-xl border border-current/15 bg-[var(--surface)] p-2'
export const FRAME_MARKET_PREVIEW = 'grid min-h-28 w-full place-items-center rounded-lg bg-[var(--surface-subtle)]'

export function FrameMarketPreview({frame, avatar, nickname, size = 'size-12', outset = 22, preferOriginalAvatar = false}: {
  frame: AvatarFramePublicInfo | null; avatar?: string | null; nickname: string; size?: string; outset?: number; preferOriginalAvatar?: boolean
}) {
  return <SafeAvatar src={avatar} name={nickname} frame={frame} className={size + ' rounded-full'} frameOutset={outset} preferOriginal={preferOriginalAvatar}/>
}
