import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getCurrentUser } from '@/lib/auth'
import { getClinicMe } from '@/lib/clinic-service'
import { ClinicPersonalCenter } from '@/components/clinic/ClinicPersonalCenter'

export const dynamic = 'force-dynamic'

export default async function ClinicMePage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login?redirect=%2Fclinic%2Fme')
  const data = await getClinicMe(user.id, { includeWebMetadata: true })
  return (
    <main className="clinic-page-shell clinic-me-page">
      <div className="clinic-detail-back"><Link href="/clinic">← 返回门诊部</Link></div>
      <header className="clinic-form-heading"><p className="clinic-kicker">ECFC · 我的门诊</p><h1>我的门诊记录</h1><p>查找你的病历、会诊和回复。搜索范围为最近的现有记录。</p></header>
      <ClinicPersonalCenter data={data} />
      <footer className="clinic-disclaimer">阿士匹灵门诊部是病友交流与情绪树洞，不提供专业医疗或心理诊断。如遇真实身体或心理健康问题，请及时寻求专业帮助。</footer>
    </main>
  )
}
