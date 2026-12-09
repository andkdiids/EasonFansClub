import { requireAdminPage } from '@/components/AdminAccess'
import { readDecorationAdmin } from '@/lib/site-decoration-server'
import { DecorationAdmin } from '@/components/decorations/DecorationAdmin'
export const dynamic = 'force-dynamic'
export default async function DecorationAdminPage() {
  if (!await requireAdminPage('/admin/decoration','site_config_manage')) return null
  const initial=await readDecorationAdmin()
  return <DecorationAdmin initial={initial} />
}
