import Link from 'next/link'
import { SafeAvatar } from '@/components/SafeAvatar'
import { UiIcon } from '@/components/UiIcon'
import type { ClinicPublicIdentity } from '@/lib/clinic-service'

export function ClinicIdentityBadge({ identity, compact = false, showUid = false, part = 'both' }: Readonly<{ identity: ClinicPublicIdentity; compact?: boolean; showUid?: boolean; part?: 'both' | 'avatar' | 'name' }>) {
  const publicIdentity = identity.type === 'public' ? identity : null
  const avatar = publicIdentity
    ? <span className="clinic-public-avatar"><SafeAvatar src={publicIdentity.avatarUrl} name={identity.displayName} uid={publicIdentity.uid} frameOutset={3} /></span>
    : <span className="clinic-anonymous-avatar" aria-hidden="true"><UiIcon name="stethoscope" /></span>
  const name = <span className={showUid ? 'clinic-identity-copy' : 'clinic-identity-name'}><span className="clinic-identity-name">{identity.displayName}</span>{showUid && publicIdentity ? <small className="clinic-visible-uid">UID {publicIdentity.uid}</small> : null}</span>
  if (part === 'avatar') return avatar
  const label = part === 'name' ? name : <span className={'clinic-identity-badge' + (compact ? ' is-compact' : '')}>{avatar}{name}</span>
  return publicIdentity?.canOpenProfile ? <Link href={publicIdentity.profileUrl} className="clinic-identity-link">{label}</Link> : label
}
