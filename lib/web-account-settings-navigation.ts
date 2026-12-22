'use client'

import { webAccountDocumentDraftGuard } from './web-account-draft-guard'

/** Opening settings must not unmount an unsaved editor before the actual switch guard runs. */
export async function navigateToWebAccountSettings(ownerId: string, navigate: () => void) {
  const guard = webAccountDocumentDraftGuard
  const status = guard.status(ownerId)
  if (status === 'clean') { navigate(); return }
  if (status === 'busy') { window.alert('当前内容正在处理，请完成后再切换账号。'); return }
  const plan = await guard.plan(ownerId, async () => 'save')
  if (!plan || !plan.confirm() || guard.status(ownerId) !== 'clean') {
    window.alert('当前内容尚未保存，请先保存草稿再切换账号。')
    return
  }
  navigate()
}
