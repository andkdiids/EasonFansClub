import { AvatarFrameEditor } from '@/components/studio/AvatarFrameEditor'
import { getCurrentUser } from '@/lib/auth'
export default async function AvatarFrameEditorPage() { const user=await getCurrentUser(); return <AvatarFrameEditor avatarUrl={user?.avatarUrl} /> }
