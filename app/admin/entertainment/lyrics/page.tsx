import { requireAdminPage } from '@/components/AdminAccess'

import { AdminLyricsManager } from './AdminLyricsManager'
import AdminSpecialPrescriptions from './AdminSpecialPrescriptions'

export const dynamic = 'force-dynamic'

export default async function AdminLyricsPage() {
  await requireAdminPage('/admin/entertainment/lyrics', 'entertainment_manage')
  return (
    <>
      
      <AdminSpecialPrescriptions />
      <AdminLyricsManager />
    </>
  )
}
