import { NextResponse } from 'next/server'
import { rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'
import { decorationPackId, decorationRevision, parseDecorationPack } from '@/lib/site-decoration'
import { changeDecorationAdmin, DecorationError, readDecorationAdmin, type DecorationAdminAction } from '@/lib/site-decoration-server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie' }

export async function GET() {
  const guard = await requireAdmin('site_config_manage')
  if (!guard.user) return guard.response
  try {
    return NextResponse.json(await readDecorationAdmin(), { headers })
  } catch {
    return NextResponse.json({ message: '暂时无法读取装扮配置' }, { status: 503, headers })
  }
}

export async function PATCH(request: Request) {
  const denied = rejectInvalidRequestOrigin(request)
  if (denied) return denied
  const guard = await requireAdmin('site_config_manage')
  if (!guard.user) return guard.response
  const body = await request.json().catch(() => null)
  let operation: DecorationAdminAction | undefined
  if (decorationRevision(body?.revision)) {
    const revision = body.revision
    if (body.action === 'SAVE') {
      const raw = body.pack
      // Mutating content cannot mutate publication status or revision by injection.
      const pack = raw && typeof raw === 'object' && !Array.isArray(raw)
        ? parseDecorationPack({ ...raw, status: 'DRAFT', revision }) : undefined
      if (pack) operation = { action: 'SAVE', pack, revision }
    } else if (body.action === 'ENABLE_OFFICIAL_CHRISTMAS') {
      operation = { action: 'ENABLE_OFFICIAL_CHRISTMAS', revision }
    } else if (body.action === 'SET_DEFAULT' && (body.id === null || decorationPackId(body.id))) {
      operation = { action: 'SET_DEFAULT', id: body.id, revision }
    } else if (decorationPackId(body.id) &&
      (body.action === 'COPY' || body.action === 'PUBLISH' || body.action === 'UNLIST' || body.action === 'DELETE' || body.action === 'APPLY_CHRISTMAS_ART')) {
      operation = { action: body.action, id: body.id, revision }
    }
  }
  if (!operation) return NextResponse.json({ message: '装扮操作或配置无效' }, { status: 400, headers })
  try {
    const id = await changeDecorationAdmin(guard.user.id, operation)
    return NextResponse.json({ id }, { headers })
  } catch (error) {
    return NextResponse.json({ message: error instanceof DecorationError ? error.message : '暂时无法更新装扮配置' },
      { status: error instanceof DecorationError ? error.status : 503, headers })
  }
}
