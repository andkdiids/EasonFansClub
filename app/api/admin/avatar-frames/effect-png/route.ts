import { randomUUID } from 'node:crypto'
import { mkdtemp, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextResponse } from 'next/server'
import { inspectFrameEffectPng, spoolFrameEffectPng, FrameEffectPngUploadError } from '@/lib/avatar-frame-effect-png-upload'
import { issueFrameEffectPngReceipt } from '@/lib/avatar-frame-effect-png-receipt'
import { missingCosConfig, uploadFrameEffectPngFileToCos } from '@/lib/tencent-cos'
import { rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'

export const runtime = 'nodejs'
let busy = false

export async function POST(request: Request) {
  const invalid = rejectInvalidRequestOrigin(request)
  if (invalid) return invalid
  const guard = await requireAdmin('avatar_frame_manage')
  if (!guard.user) return guard.response
  if (process.env.AVATAR_FRAME_EFFECT_PNG_UPLOAD !== '1') return NextResponse.json({ message: '暂未开放特效 PNG 上传' }, { status: 404 })
  if (missingCosConfig().length) return NextResponse.json({ message: '素材存储暂不可用' }, { status: 503 })
  if (busy) return NextResponse.json({ message: '正在校验另一份特效，请稍后再试' }, { status: 503, headers: { 'Retry-After': '10' } })
  busy = true
  let dir: string | null = null
  try {
    dir = await mkdtemp(join(tmpdir(), 'avatar-effect-png-'))
    const path = join(dir, 'source.png')
    const bytes = await spoolFrameEffectPng(request, path)
    const result = await inspectFrameEffectPng(path, bytes)
    if (request.signal.aborted) return new Response(null, { status: 408 })
    const key = `avatar-frame-effect-png/${new Date().toISOString().slice(0, 7)}/${randomUUID()}.png`
    const uploadReceipt = issueFrameEffectPngReceipt({ owner: guard.user.id, key, width: result.width, height: result.height })
    if (!uploadReceipt) return NextResponse.json({ message: '素材签名暂不可用' }, { status: 503 })
    const imageUrl = await uploadFrameEffectPngFileToCos(key, path, bytes)
    return NextResponse.json({ imageUrl, uploadReceipt, ...result, bytes }, { status: 201, headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (error instanceof FrameEffectPngUploadError) return NextResponse.json({ message: error.message }, { status: error.status })
    if (request.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
      return NextResponse.json({ message: '上传中断，请重试' }, { status: 408 })
    }
    return NextResponse.json({ message: '暂时无法处理特效 PNG，请稍后重试' }, { status: 502 })
  } finally {
    if (dir) {
      await unlink(join(dir, 'source.png')).catch(() => {})
      await rmdir(dir).catch(() => {})
    }
    busy = false
  }
}
