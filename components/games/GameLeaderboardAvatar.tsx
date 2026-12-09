import { SafeAvatar } from '@/components/SafeAvatar'

export function GameLeaderboardAvatar({ src, uid, name }: Readonly<{ src?: string | null; uid: number; name: string }>) {
  return (
    <span className="game-ranking-avatar-slot">
      <span className="game-ranking-avatar-base">
        <SafeAvatar src={src} name={name} uid={uid} variant="avatar-sm" frameOutset={5} />
      </span>
    </span>
  )
}
