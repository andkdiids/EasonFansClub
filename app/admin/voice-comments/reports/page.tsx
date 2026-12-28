import Link from 'next/link'
import {notFound} from 'next/navigation'
import {requireAdminPage} from '@/components/AdminAccess'
import {hasAdminPermission} from '@/lib/admin-permissions'
import {VoiceReviewPanel} from './VoiceReviewPanel'
export const dynamic='force-dynamic'
export default async function VoiceReportReviewPage(){
 const admin=await requireAdminPage('/admin/voice-comments/reports','voice_review')
 if(process.env.VOICE_COMMENT_RUNTIME_ENABLED!=='1')notFound()
 const canManage=await hasAdminPermission(admin,'voice_manage')
 return <main className="space-y-3"><header className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-xl font-semibold">語音舉報</h1><div className="flex gap-2 text-sm"><Link className="underline" href="/admin/review">← 返回審核中心</Link>{canManage?<Link href="/admin/voice-comments" className="underline">語音限制及配置</Link>:null}</div></header><VoiceReviewPanel canManage={canManage}/></main>
}
