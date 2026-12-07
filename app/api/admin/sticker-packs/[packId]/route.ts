import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { requireAdmin, sanitizeText } from '@/lib/security'
import { getManagedStickerPack, performStickerPackAdminAction } from '@/lib/sticker-pack-admin'
import type { PackAdminAction } from '@/lib/sticker-pack-lifecycle'
import { checkBannedWords } from '@/lib/content-moderation'
import { STICKER_MAX_DESCRIPTION_LENGTH, STICKER_MAX_PACK_NAME_LENGTH } from '@/lib/sticker-upload'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization' }
const actions = ['edit', 'delist', 'relist', 'delete', 'disable-assets', 'restore-assets'] as const
type Context = { params: Promise<{ packId: string }> }

export async function GET(request: Request, { params }: Context) {
  const guard = await requireAdmin('sticker_manage', request)
  if (!guard.user) return guard.response
  const pack = await getManagedStickerPack((await params).packId)
  return pack ? NextResponse.json({ pack }, { headers })
    : NextResponse.json({ message: '没有找到这个合集。' }, { status: 404, headers })
}

export async function PATCH(request: Request, { params }: Context) {
  const guard = await requireAdmin('sticker_manage', request)
  if (!guard.user) return guard.response
  const body = await request.json().catch(() => null)
  const action = body?.action as PackAdminAction
  if (!(actions as readonly string[]).includes(action)) return NextResponse.json({ message: '无效的操作。' }, { status: 400, headers })
  if ((action === 'delete' || action === 'disable-assets') && body.confirm !== true) {
    return NextResponse.json({ message: '请先确认影响范围。' }, { status: 400, headers })
  }
  const reason = sanitizeText(body.reason, 200) || undefined
  if (action === 'disable-assets' && !reason) return NextResponse.json({ message: '请填写禁用素材的原因。' }, { status: 400, headers })
  const edit = action === 'edit' ? {
    name: sanitizeText(body.name, STICKER_MAX_PACK_NAME_LENGTH),
    description: sanitizeText(body.description, STICKER_MAX_DESCRIPTION_LENGTH) || null,
    category: sanitizeText(body.category, 40) || null,
  } : undefined
  if (edit && !edit.name) return NextResponse.json({ message: '请填写合集名称。' }, { status: 400, headers })
  try {
    if (edit && (await checkBannedWords([edit.name, edit.description, edit.category].filter(Boolean).join('\n'))).blocked) {
      return NextResponse.json({ message: '合集资料包含不允许的词语。' }, { status: 400, headers })
    }
    const { packId } = await params
    const result = await performStickerPackAdminAction({ packId, adminId: guard.user.id, action, edit, reason,
      expectedUpdatedAt: typeof body.expectedUpdatedAt === 'string' ? body.expectedUpdatedAt : undefined })
    if (result.kind === 'missing') return NextResponse.json({ message: '没有找到这个合集。' }, { status: 404, headers })
    if (result.kind === 'stale') return NextResponse.json({ message: '合集已被更新，请刷新后再操作。' }, { status: 409, headers })
    if (result.kind === 'conflict') return NextResponse.json({ message: '当前状态不允许此操作。' }, { status: 409, headers })
    if (result.changed) {
      try {
        for (const path of ['/admin/stickers', '/admin/review', '/stickers', '/market', '/profile/stickers',
          '/stickers/' + packId, '/profile/stickers/' + packId + '/edit']) revalidatePath(path)
        if (action === 'disable-assets' || action === 'restore-assets') revalidatePath('/forum')
      } catch (error) {
        // The state transaction was committed; do not misreport a cache refresh failure as a rejected mutation.
        console.error('[admin.sticker.pack.revalidate]', { packId, error })
      }
    }
    return NextResponse.json({ pack: result.pack, changed: result.changed }, { headers })
  } catch (error) {
    console.error('[admin.sticker.pack.mutation]', { action, error })
    return NextResponse.json({ message: '保存失败，合集未确认更新。请重试。' }, { status: 500, headers })
  }
}
