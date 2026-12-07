import { requireAdminPage } from '@/components/AdminAccess'
import { FrameMarketManager } from './FrameMarketManager'
export const dynamic='force-dynamic'
export default async function FrameMarketAdminPage(){await requireAdminPage('/admin/avatar-frame-market','avatar_frame_manage');return <main className="mx-auto max-w-7xl p-4"><FrameMarketManager/></main>}
