import { AvatarFrameEditor } from '@/components/studio/AvatarFrameEditor'
import { getCurrentUser } from '@/lib/auth'
export default async function AvatarFrameEditorPage({searchParams}:{searchParams:Promise<{project?:string}>}) {const [user,query]=await Promise.all([getCurrentUser(),searchParams]);return <AvatarFrameEditor key={`${user?.uid??'guest'}:${query.project??'new'}`} avatarUrl={user?.avatarUrl} viewerUid={user?.uid} viewerId={user?.id} projectId={query.project} />}
