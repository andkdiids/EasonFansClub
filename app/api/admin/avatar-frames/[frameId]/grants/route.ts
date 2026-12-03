import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { rejectInvalidRequestOrigin, requireAdmin, sanitizeText } from '@/lib/security'
import { grantAvatarFrameWithDb, notifyAvatarFrameGranted } from '@/lib/avatar-frame-service'
import { isAvatarFrameValidityType } from '@/lib/avatar-frame'

export const dynamic = 'force-dynamic'

const idPattern = /^[A-Za-z0-9_-]{1,191}$/

export async function GET(request: Request, { params }: { params: Promise<{ frameId: string }> }) {
  const guard = await requireAdmin('avatar_frame_manage')
  if (!guard.user) return guard.response
  const { frameId } = await params
  if (!idPattern.test(frameId)) return NextResponse.json({ message: '头像框不存在' }, { status: 404 })
  const url = new URL(request.url)
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1)
  const pageSize = Math.min(50, Math.max(5, Number.parseInt(url.searchParams.get('pageSize') || '20', 10) || 20))

  const [total, rows] = await prisma.$transaction([
    prisma.userAvatarFrame.count({ where: { avatarFrameId: frameId } }),
    prisma.userAvatarFrame.findMany({
      where: { avatarFrameId: frameId },
      orderBy: { grantedAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        sourceType: true,
        sourceId: true,
        sourceLabel: true,
        grantedAt: true,
        expiresAt: true,
        status: true,
        grantReason: true,
        User: { select: { uid: true, nickname: true } },
        GrantedBy: { select: { uid: true, nickname: true } },
      },
    }),
  ])

  return NextResponse.json({
    grants: rows.map((row) => ({
      id: row.id,
      uid: row.User.uid,
      nickname: row.User.nickname,
      sourceType: row.sourceType,
      sourceId: row.sourceId,
      sourceLabel: row.sourceLabel,
      grantedAt: row.grantedAt.toISOString(),
      expiresAt: row.expiresAt?.toISOString() ?? null,
      status: row.status,
      grantReason: row.grantReason,
      grantedBy: row.GrantedBy ? { uid: row.GrantedBy.uid, nickname: row.GrantedBy.nickname } : null,
    })),
    pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } })
}

/** 后台指定用户发放：唯一写入口，记录操作人与来源，天然幂等。 */
export async function POST(request: Request, { params }: { params: Promise<{ frameId: string }> }) {
  const invalidOrigin = rejectInvalidRequestOrigin(request)
  if (invalidOrigin) return invalidOrigin
  const guard = await requireAdmin('avatar_frame_manage')
  if (!guard.user) return guard.response
  const { frameId } = await params
  if (!idPattern.test(frameId)) return NextResponse.json({ message: '头像框不存在' }, { status: 404 })

  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ message: '参数无效' }, { status: 400 })
  const input = body as Record<string, unknown>
  const uid = Number(input.uid)
  if (!Number.isSafeInteger(uid) || uid <= 0) return NextResponse.json({ message: '请填写有效的 UID' }, { status: 400 })

  const user = await prisma.user.findUnique({ where: { uid }, select: { id: true, nickname: true, isDeleted: true, status: true } })
  if (!user || user.isDeleted || user.status !== 'ACTIVE') return NextResponse.json({ message: '用户不存在或不可用' }, { status: 404 })

  const frame = await prisma.avatarFrame.findUnique({
    where: { id: frameId },
    select: { id: true, name: true, imageUrl: true, status: true, defaultValidityType: true, defaultValidityDays: true, defaultExpiresAt: true },
  })
  if (!frame) return NextResponse.json({ message: '头像框不存在' }, { status: 404 })
  if (frame.status !== 'ACTIVE') return NextResponse.json({ message: '头像框已停用，无法发放' }, { status: 409 })

  const validityType = isAvatarFrameValidityType(input.validityType) ? input.validityType : frame.defaultValidityType
  // 未显式指定有效期时回落到头像框自身的默认设置，避免“按默认发放”直接报错。
  const requestedDays = Number(input.validityDays)
  const validityDays = Number.isSafeInteger(requestedDays) && requestedDays > 0 ? requestedDays : frame.defaultValidityDays
  const expiresInput = typeof input.expiresAt === 'string' && input.expiresAt.trim()
    ? new Date(input.expiresAt)
    : validityType === 'FIXED_DATE' ? frame.defaultExpiresAt : null
  if (validityType === 'DAYS' && (!Number.isSafeInteger(validityDays) || (validityDays as number) <= 0 || (validityDays as number) > 3650)) {
    return NextResponse.json({ message: '有效天数必须是 1-3650 的整数' }, { status: 400 })
  }
  if (validityType === 'FIXED_DATE' && (!expiresInput || !Number.isFinite(expiresInput.getTime()))) {
    return NextResponse.json({ message: '请填写有效的截止时间' }, { status: 400 })
  }

  const reason = sanitizeText(input.reason, 200)
  // 幂等维度包含操作时间戳之外的稳定标识：同一管理员对同一用户重复点击不会重复发放。
  const scope = `admin:${guard.user.id}:${uid}:${new Date().toISOString().slice(0, 10)}`
  const result = await grantAvatarFrameWithDb(prisma, {
    userId: user.id,
    avatarFrameId: frame.id,
    sourceType: 'ADMIN_GRANT',
    sourceId: guard.user.id,
    sourceLabel: '后台发放',
    grantedBy: guard.user.id,
    grantReason: reason || '管理员发放',
    validityType,
    validityDays: validityType === 'DAYS' ? validityDays : null,
    expiresAt: validityType === 'FIXED_DATE' ? expiresInput : null,
    idempotencyScope: scope,
  })

  if (result.created) {
    await notifyAvatarFrameGranted({
      userId: user.id,
      recordId: result.recordId,
      frameName: frame.name,
      imageUrl: frame.imageUrl,
      sourceLabel: '后台发放',
      expiresAt: result.expiresAt,
    })
  }

  return NextResponse.json({ created: result.created, recordId: result.recordId, expiresAt: result.expiresAt?.toISOString() ?? null, nickname: user.nickname }, { status: result.created ? 201 : 200 })
}
