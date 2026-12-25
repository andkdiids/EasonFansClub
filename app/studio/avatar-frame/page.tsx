import { AvatarFrameEditor } from '@/components/studio/AvatarFrameEditor'
import { AvatarFrameStart } from '@/components/studio/AvatarFrameStart'
import { getCurrentUser } from '@/lib/auth'
export default async function AvatarFrameEditorPage({searchParams}:{searchParams:Promise<{project?:string;fresh?:string;resume?:string}>}) {
 const [user,query]=await Promise.all([getCurrentUser(),searchParams])
 const project = typeof query.project === 'string' ? query.project : undefined
 const fresh = typeof query.fresh === 'string' && /^[a-f0-9-]{36}$/.test(query.fresh) ? query.fresh : undefined
 if (!project && !fresh && query.resume !== '1') return <AvatarFrameStart viewerUid={user?.uid} />
 return <AvatarFrameEditor key={`${user?.uid??'guest'}:${project??fresh??'legacy'}`} avatarUrl={user?.avatarUrl} viewerUid={user?.uid} viewerId={user?.id} projectId={project} fresh={fresh} />
}
