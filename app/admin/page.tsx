import { requireAdminPage } from '@/components/AdminAccess'
import { AdminHomeSurface } from '@/components/AdminHomeSurface'
import { getAdminPermissionSet, isSuperAdmin } from '@/lib/admin-permissions'
import { visibleAdminNavigation } from '@/lib/admin-navigation'

export const dynamic = 'force-dynamic'


export default async function AdminPage() {
  const currentUser = await requireAdminPage('/admin')
  const permissionSet = await getAdminPermissionSet(currentUser)
  const superAdmin = isSuperAdmin(currentUser)
  const visibleGroups = visibleAdminNavigation(permissionSet, superAdmin, process.env.VOICE_COMMENT_RUNTIME_ENABLED === '1')
  return (
    <main className="mx-auto flex max-w-7xl flex-col gap-5 px-4 py-5 sm:gap-6 sm:px-5 sm:py-7">
      <AdminHomeSurface groups={visibleGroups} />
    </main>
  )
}
