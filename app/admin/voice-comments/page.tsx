import Link from 'next/link'
import {requireAdminPage} from '@/components/AdminAccess'
import {hasAdminPermission} from '@/lib/admin-permissions'
import {VoiceAdminManager} from './VoiceAdminManager'
import {notFound} from 'next/navigation'
export const dynamic='force-dynamic'
export default async function VoiceCommentsAdminPage({searchParams}:{searchParams:Promise<{tab?:string}>}){
 const admin=await requireAdminPage('/admin/voice-comments','voice_manage')
 if(process.env.VOICE_COMMENT_RUNTIME_ENABLED!=='1')notFound()
 const canReview=await hasAdminPermission(admin,'voice_review')
 const params=await searchParams,tab=['chameleon','config','statistics','restrictions'].includes(params.tab||'')?params.tab:'restrictions'
 return <main className="space-y-3"><header className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-xl font-semibold">語音評論管理</h1><Link href="/admin" className="text-sm underline">← 返回管理後台</Link></header><VoiceAdminManager superAdmin={admin.role==='SUPER_ADMIN'} canReview={canReview} initialTab={tab}/></main>
}
