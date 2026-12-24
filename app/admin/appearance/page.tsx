
import { requireAdminPage } from '@/components/AdminAccess'
import { getSiteAppearance } from '@/lib/site-config'
import { AppearanceForm } from './AppearanceForm'
import { DynamicImageSettingsPanel } from './DynamicImageSettingsPanel'
import { getDynamicImageConfig } from '@/lib/dynamic-image-config-server'

export const dynamic = 'force-dynamic'

export default async function AdminAppearancePage() {
  if (!await requireAdminPage('/admin/appearance', 'site_config_manage')) return null

  const [config,dynamicImages] = await Promise.all([getSiteAppearance(),getDynamicImageConfig().catch(()=>null)])

  return (
    <>
      
      <main className="mx-auto max-w-6xl px-5 py-8">
        <AppearanceForm initialConfig={config} />
        {dynamicImages?<DynamicImageSettingsPanel initial={dynamicImages.config} revision={dynamicImages.revision}/>:null}
      </main>
    </>
  )
}
