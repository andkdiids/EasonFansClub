import { NextResponse } from 'next/server'
import { safeDb } from '@/lib/db-timeout'
import { getProfileVisibility, isProfileModuleVisible } from '@/lib/user-privacy'
import { prisma } from '@/lib/prisma'
import { getProfileRecordPreferences } from '@/lib/profile-record-preferences'
import { parseUidParam } from '@/lib/uid'
import { resolveRequestAuth } from '@/lib/security'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { loadProfilePostGroupViews } from '@/lib/profile-post-group-views'

import { buildProfilePostWhere } from '@/lib/post-moderation'
import { resolveProfilePostScope, PROFILE_POST_PRIVATE_HEADERS } from '@/lib/profile-post-access'

type RouteContext = { params: Promise<{ userId: string }> }

export async function GET(request: Request, context: RouteContext) {
  const { userId } = await context.params
  const uid = parseUidParam(userId)
  if (uid === null) return NextResponse.json({ message: '用户不存在' }, { status: 404 })

  const auth = await resolveRequestAuth(request)
  if (auth.response) return auth.response
  const [viewer, target] = await Promise.all([
    Promise.resolve(auth.user),
    prisma.user.findFirst({
      where: { uid, status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } },
      select: { id: true },
    }),
  ])
  if (!target) return NextResponse.json({ message: '用户不存在' }, { status: 404 })

  const visibility = await getProfileVisibility(target.id, viewer?.id)
  if (!isProfileModuleVisible(visibility.settings, 'posts', visibility.isSelf)) {
    return NextResponse.json({ groups: [] }, { headers: PROFILE_POST_PRIVATE_HEADERS })
  }

  if (!visibility.isSelf) {
    try {
      const preferences = await getProfileRecordPreferences(target.id)
      if (preferences.find((preference) => preference.key === 'posts')?.visible === false) {
        return NextResponse.json({ groups: [] }, { headers: PROFILE_POST_PRIVATE_HEADERS })
      }
    } catch {
      return NextResponse.json({ groups: [] }, { status: 503, headers: PROFILE_POST_PRIVATE_HEADERS })
    }
  }
  const now = new Date()
  const scope = await resolveProfilePostScope(target.id, viewer?.id, visibility, now)
  if (!scope.allowed) return NextResponse.json({ groups: [], profilePostWindow: scope.window }, { headers: PROFILE_POST_PRIVATE_HEADERS })
  const canViewPendingPosts = Boolean(viewer && (visibility.isSelf || await hasAdminPermission(viewer, 'post_manage')))
  const groups = await safeDb(
    'userPostGroups.list',
    loadProfilePostGroupViews({ ownerId: target.id, canViewPendingPosts, isSelf: visibility.isSelf, postWhere: scope.where(buildProfilePostWhere(target.id, canViewPendingPosts, now)) }),
    [],
  )
  return NextResponse.json({ groups, profilePostWindow: scope.window, profilePostRevision: scope.revision }, { headers: PROFILE_POST_PRIVATE_HEADERS })
}
