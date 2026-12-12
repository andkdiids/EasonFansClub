import { canServiceExistingShunPack } from '@/lib/shun-pack-service-attestation'
import { getSessionUserFromCookie } from '@/lib/auth'
import { isShunHistoryRecordId } from '@/lib/shun-result'
import { ShunMasterClient } from './ShunMasterClient'

export const metadata = { title: '顺大师' }

export default async function ShunMasterPage({ searchParams }: { searchParams: Promise<{ record?: string; side?: string; letter?: string; captureLetter?: string; items?: string; challenge?: string; defense?: string }> }) {
  const [{ record, side, letter, captureLetter, items, challenge, defense }, user] = await Promise.all([searchParams, getSessionUserFromCookie()])
  const focus = isShunHistoryRecordId(record) ? record : undefined
  const captureFocus = focus && !focus.startsWith('revenge-') ? focus : undefined
  // `letter=1` is the notification flag and targets the focused round; an explicit
  // letter id is also accepted. A flag without a target, or a malformed value, is
  // dropped here — the server still re-checks ownership before returning content.
  const autoLetterId = captureFocus && letter === '1' ? captureFocus
    : typeof letter === 'string' && letter !== '1' && /^[a-z0-9]{1,40}$/.test(letter) ? letter : undefined
  // V5: the capture counter note uses its own one-shot flag on the same record.
  const autoCaptureLetterId = captureFocus && captureLetter === '1' ? captureFocus : undefined
  const canOpenExistingLetters = Boolean(user) && canServiceExistingShunPack()
  const challengeId = canOpenExistingLetters && typeof challenge === 'string'
    && /^[a-z0-9]{20,64}$/.test(challenge) ? challenge : undefined
  const defenseId = canOpenExistingLetters && typeof defense === 'string'
    && /^[a-z0-9]{20,36}$/.test(defense) ? defense : undefined
  return <ShunMasterClient key={JSON.stringify([user?.id, focus, autoLetterId ?? null, autoCaptureLetterId ?? null, items === '1', challengeId, defenseId])}
    sessionUserId={user?.id} initialItemsOpen={items === '1'} initialGuest={!user} focusedRecord={focus} initialSide={side === 'out' || !focus ? 'out' : 'in'}
    autoLetterId={autoLetterId} autoCaptureLetterId={autoCaptureLetterId} initialChallengeId={challengeId} initialDefenseLetterId={defenseId} />
}
