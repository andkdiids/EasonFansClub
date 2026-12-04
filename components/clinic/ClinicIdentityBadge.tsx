import Link from 'next/link'
import { SafeAvatar } from '@/components/SafeAvatar'
import { UiIcon } from '@/components/UiIcon'
import { UserDisplayName } from '@/components/UserDisplayName'
import type { ClinicPublicIdentity } from '@/lib/clinic-service'

export function ClinicIdentityBadge({ identity, compact = false, showUid = false }: Readonly<{ identity: ClinicPublicIdentity; compact?: boolean; showUid?: boolean }>) {
  if (identity.type === 'anonymous') {
    return (
      <span className={`clinic-identity-badge ${compact ? 'is-compact' : ''}`}>
        <span className="clinic-anonymous-avatar" aria-hidden="true"><UiIcon name="stethoscope" /></span>
        <span className="clinic-identity-name">{identity.displayName}</span>
      </span>
    )
  }

  const badge = (
    <span className={`clinic-identity-badge ${compact ? 'is-compact' : ''}`}>
      <span className="clinic-public-avatar"><SafeAvatar src={identity.avatarUrl} name={identity.displayName} uid={identity.uid} /></span>
      <span className={showUid ? 'clinic-identity-copy' : 'clinic-identity-name'}><UserDisplayName name={identity.displayName} uid={identity.uid} badges={identity.equippedBadges} badge={identity.equippedBadge} compact />{showUid ? <small className="clinic-visible-uid">UID {identity.uid}</small> : null}</span>
    </span>
  )
  return identity.canOpenProfile ? <Link href={identity.profileUrl} className="clinic-identity-link">{badge}</Link> : badge
}
