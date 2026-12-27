import { notFound } from 'next/navigation'
import { requireAdminPage } from '@/components/AdminAccess'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { topicSuggestionEnabled } from '@/lib/topic-suggestion-visibility'
import { SuggestionTopicAdmin } from '@/components/activities/SuggestionTopicAdmin'
export const dynamic='force-dynamic'
export default async function SuggestionAdminPage(){
  if(!topicSuggestionEnabled())notFound()
  const user=await requireAdminPage('/admin/activities/suggestions','activity_manage')
  const canManageRewards=await hasAdminPermission(user,'user_reward_manage')
  return <main className="site-page-main flat-page mx-auto w-full max-w-6xl space-y-5 px-4 py-6 sm:px-5 sm:py-8"><SuggestionTopicAdmin key={user.id} canManageRewards={canManageRewards}/></main>
}
