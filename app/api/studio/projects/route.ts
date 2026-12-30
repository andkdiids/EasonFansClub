import { persistPrivateProjectThumbnail } from '@/lib/studio/private-thumbnail-store'
import { studioThumbnailView } from '@/lib/studio/thumbnail-view'
import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { NextResponse } from 'next/server'
import sharp from 'sharp'
import { getStudioTool } from '@/lib/studio/tools'
import { prisma } from '@/lib/prisma'
import { rejectInvalidRequestOrigin, requireRequestUser, sanitizeText } from '@/lib/security'
import { parseStudioThumbnail } from '@/lib/studio/thumbnail'
import { uploadSiteImage } from '@/lib/site-media-storage'
import { normalizeBeadProjectData } from '@/lib/studio/beads/compat'
import { CURRENT_BEAD_PROJECT_VERSION } from '@/lib/studio/beads/types'
import { headCosObject } from '@/lib/tencent-cos'
import { BEETHOVEN_ARTIST_ID } from '@/lib/studio/artists'
import { completeTask } from '@/lib/growth-tasks/service'
import { parseStudioPhysicalCover, publicStudioPhysicalCover, ownedStudioPhysicalCoverKey } from '@/lib/studio/physical-cover'

export const dynamic = 'force-dynamic'

const MAX_DATA_BYTES = 1_200_000
const MAX_BODY_BYTES = MAX_DATA_BYTES + 10000

function errorResponse(code: string, message: string, status: number) {
  return NextResponse.json({ ok: false, code, message }, { status })
}

async function uploadStudioThumbnail(value: string | null, userId: string, projectId: string, previousUrl: string | null) {
  if (!value) return null
  try {
    const encoded = value.slice(value.indexOf(',') + 1)
    const input = Buffer.from(encoded, 'base64')
    const output = await sharp(input, { failOn: 'error', limitInputPixels: 4_000_000 })
      .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer()
    const hash = createHash('sha256').update(output).digest('hex').slice(0, 24)
    if (previousUrl?.includes(`/${hash}.webp`)) return previousUrl
    return await uploadSiteImage({ key: `studio/projects/${userId}/${projectId}/${hash}.webp`, body: output, contentType: 'image/webp' })
  } catch {
    return null
  }
}

function parseData(value: unknown, toolSlug: string): Prisma.InputJsonValue | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  if (toolSlug === 'beads') {
    const normalized = normalizeBeadProjectData(value)
    if (!normalized) return null
    let serialized: string
    try { serialized = JSON.stringify(normalized) } catch { return null }
    if (new TextEncoder().encode(serialized).byteLength > MAX_DATA_BYTES) return null
    return JSON.parse(serialized) as Prisma.InputJsonValue
  }
  const candidate = value as Record<string, unknown>
  if (candidate.tool !== toolSlug || candidate.version !== 1) return null
  const pattern = candidate.pattern
  if (!pattern || typeof pattern !== 'object' || Array.isArray(pattern)) return null
  const patternRecord = pattern as Record<string, unknown>
  const cells = patternRecord.cells
  const palette = patternRecord.palette
  const width = Number(patternRecord.width)
  const height = Number(patternRecord.height)
  if (!Array.isArray(cells) || !Array.isArray(palette) || palette.length < 1 || palette.length > 1000 || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 200 || height > 200 || cells.length !== width * height || cells.length > 40000) return null
  if (palette.some((color) => !color || typeof color !== 'object' || typeof (color as Record<string, unknown>).code !== 'string' || typeof (color as Record<string, unknown>).hex !== 'string')) return null
  if (cells.some((cell) => !Number.isInteger(cell) || Number(cell) < -1 || Number(cell) >= palette.length)) return null
  const completed = candidate.completed
  if (completed !== undefined && (!Array.isArray(completed) || completed.some((index) => !Number.isInteger(index) || Number(index) < 0 || Number(index) >= cells.length))) return null
  let serialized: string
  try { serialized = JSON.stringify(value) } catch { return null }
  if (new TextEncoder().encode(serialized).byteLength > MAX_DATA_BYTES) return null
  return JSON.parse(serialized) as Prisma.InputJsonValue
}

function projectMetadata(data: Prisma.InputJsonValue | Prisma.JsonValue | null) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined
  const pattern = (data as Record<string, unknown>).pattern
  if (!pattern || typeof pattern !== 'object' || Array.isArray(pattern)) return undefined
  const row = pattern as Record<string, unknown>
  const width = typeof row.width === 'number' ? row.width : undefined
  const height = typeof row.height === 'number' ? row.height : undefined
  const cells = Array.isArray(row.cells) ? row.cells : []
  const usedColors = new Set(cells.filter((cell): cell is number => typeof cell === 'number' && cell >= 0))
  return { width, height, totalBeads: cells.filter((cell) => typeof cell === 'number' && cell >= 0).length, colorCount: usedColors.size }
}

type StudioProjectWriter = Pick<typeof prisma, 'studioProject'>

function projectView(project: { id: string; toolSlug: string; title: string; description: string | null; version: number; data: Prisma.JsonValue; thumbnailUrl: string | null; physicalCoverImage: string | null; likeCount: number; favoriteCount: number; viewCount: number; downloadCount: number; visibility: string; reviewStatus: string; createdAt: Date; updatedAt: Date; lastOpenedAt: Date | null }, includeData = false) {
  return {
    id: project.id,
    toolSlug: project.toolSlug,
    title: project.title,
    description: project.description,
    version: project.version,
    thumbnailUrl: studioThumbnailView(project.id, project.thumbnailUrl),
    physicalCoverImage: publicStudioPhysicalCover(project.physicalCoverImage),
    likeCount: project.likeCount,
    favoriteCount: project.favoriteCount,
    viewCount: project.viewCount,
    downloadCount: project.downloadCount,
    visibility: project.visibility,
    reviewStatus: project.reviewStatus,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
    lastOpenedAt: project.lastOpenedAt?.toISOString() || null,
    metadata: projectMetadata(project.data),
    ...(includeData ? { data: project.data } : {}),
  }
}

export async function GET(request: Request) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const page=Math.min(100000,Math.max(1,Number(new URL(request.url).searchParams.get('page'))||1))
  const projects = await prisma.studioProject.findMany({
    where: { userId: guard.user.id },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    take: 100,skip:(Math.trunc(page)-1)*100,
    include:{FrameSubmissions:{orderBy:{version:'desc'},take:1,select:{status:true,rejectReason:true,submittedAt:true,finalAssetId:true,version:true}},FrameMarketProduct:{select:{id:true,listed:true,saleCount:true,violationDisabled:true}}},
  })
  return NextResponse.json({page,hasMore:projects.length===100,projects:projects.map((project) => ({...projectView(project),...(project.toolSlug==='avatar-frame'?{frameSubmission:project.FrameSubmissions?.[0]??null,frameProduct:project.FrameMarketProduct??null,thumbnailUrl:project.FrameSubmissions?.[0]?'/api/studio/frame-assets/'+project.FrameSubmissions[0].finalAssetId:null}:{})})) }, { headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization' } })
}

export async function POST(request: Request) {
  const originError = rejectInvalidRequestOrigin(request)
  if (originError) return originError
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  let body: Record<string, unknown>
  let rawText = ''
  try {
    rawText = await request.text()
    if (rawText.length > MAX_BODY_BYTES) return errorResponse('PAYLOAD_TOO_LARGE', '作品数据过大，无法保存到云端', 413)
    const parsed = JSON.parse(rawText) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return errorResponse('INVALID_PROJECT_DATA', '作品数据格式错误，请重新尝试保存', 400)
    body = parsed as Record<string, unknown>
  } catch {
    return errorResponse('INVALID_PROJECT_DATA', '作品数据格式错误，请重新尝试保存', 400)
  }
  const toolSlug = typeof body.toolSlug === 'string' ? body.toolSlug.trim() : ''
  if (toolSlug === 'avatar-frame') return errorResponse('FRAME_WORKFLOW_REQUIRED', '头像框请使用专用草稿与审核流程', 409)
  const nativeSave = /^Bearer\s+/i.test(request.headers.get('authorization') || '')
  if (nativeSave && toolSlug !== 'beads') return errorResponse('TOOL_UNAVAILABLE', '当前 App 仅支持拼豆作品云端保存', 400)
  const tool = getStudioTool(toolSlug)
  if (!tool || !tool.enabled || (tool.status !== 'AVAILABLE' && tool.status !== 'BETA')) return errorResponse('TOOL_UNAVAILABLE', '创作工具暂不可用', 400)
  const data = parseData(body.data, toolSlug)
  if (!data) return errorResponse('INVALID_PROJECT_DATA', '作品数据格式错误，请重新尝试保存', 400)
  const title = sanitizeText(body.title, 160) || '未命名作品'
  const description = sanitizeText(body.description, 500) || null
  const thumbnailUrl = parseStudioThumbnail(body.thumbnailUrl)
  const physicalCover = parseStudioPhysicalCover(body.physicalCoverImage)
  if (!physicalCover.valid) return errorResponse('INVALID_PHYSICAL_COVER', '实物封面地址无效，请重新上传图片', 400)
  const physicalCoverImage = physicalCover.value
  const requestedId = typeof body.projectId === 'string' ? body.projectId.trim() : ''
  try {
    const existing = requestedId ? await prisma.studioProject.findFirst({ where: { id: requestedId, userId: guard.user.id }, select: { id: true, thumbnailUrl: true, artistId: true, toolSlug: true, physicalCoverImage: true } }) : null
    if (existing && existing.toolSlug !== toolSlug) return errorResponse('PROJECT_TOOL_IMMUTABLE', '不能改变已有作品类型', 409)
    // Preserve old covers on unchanged saves; all newly supplied native cover
    // URLs must be existing uploader-generated objects in this account scope.
    if (nativeSave && physicalCoverImage && physicalCoverImage !== existing?.physicalCoverImage) {
      const key = ownedStudioPhysicalCoverKey(physicalCoverImage, guard.user.id)
      if (!key) return errorResponse('INVALID_PHYSICAL_COVER', '实物封面地址无效，请重新上传图片', 400)
      if (!(await headCosObject(key, 3000))) return errorResponse('INVALID_PHYSICAL_COVER', '实物封面不存在，请重新上传图片', 400)
    }
    // Core work data is persisted WITHOUT the preview image so a preview/upload
    // failure can never lose the saved work. The preview is attached only after
    // it is successfully generated and uploaded.
    const createProject = (client: StudioProjectWriter) => client.studioProject.create({
      data: {
        ...(requestedId ? { id: requestedId } : {}),
        userId: guard.user.id,
        ...(toolSlug === 'beads' ? { artistId: BEETHOVEN_ARTIST_ID } : {}),
        toolSlug,
        title,
        description,
        version: toolSlug === 'beads' ? CURRENT_BEAD_PROJECT_VERSION : 1,
        data,
        ...(physicalCoverImage !== undefined ? { physicalCoverImage } : {}),
        lastOpenedAt: new Date(),
      },
    })
    const project = existing
      ? await prisma.studioProject.update({ where: { id: existing.id }, data: { ...(toolSlug === 'beads' && !existing.artistId ? { artistId: BEETHOVEN_ARTIST_ID } : {}), toolSlug, title, ...(nativeSave && !Object.hasOwn(body, 'description') ? {} : { description }), version: toolSlug === 'beads' ? CURRENT_BEAD_PROJECT_VERSION : 1, data, ...(physicalCoverImage !== undefined ? { physicalCoverImage } : {}), lastOpenedAt: new Date() } })
      : toolSlug !== 'beads' || typeof prisma.$transaction !== 'function'
        ? await createProject(prisma)
        : await prisma.$transaction(async (tx) => {
            const created = await createProject(tx)
            await completeTask(tx, { userId: guard.user.id, taskCode: 'FIRST_BEAD_PROJECT', periodKey: 'ALL', sourceEventId: created.id })
            return created
          })
    // Keep new private objects off until the deployment's unsigned COS/CDN denial canary passes.
    if (toolSlug === 'beads' && process.env.STUDIO_PRIVATE_THUMBNAIL_WRITES === 'true') {
      const result = await persistPrivateProjectThumbnail({ ...project, userActive: true })
      const view = result.saved ? { ...project, thumbnailUrl: result.marker } : project
      return NextResponse.json(
        { ok: true, project: projectView(view, true), previewSaved: result.saved },
        { headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization' } },
      )
    }
    // A rollout pause must not replace a guarded thumbnail with a legacy public object.
    // A native save never creates a new public thumbnail while private writes are paused.
    const nativeBeadSave = toolSlug === 'beads' && nativeSave
    const uploadedThumbnail = nativeBeadSave || project.thumbnailUrl?.startsWith('studio-thumb:') ? null : await uploadStudioThumbnail(thumbnailUrl, guard.user.id, project.id, existing?.thumbnailUrl || null)
    const persistedProject = uploadedThumbnail ? await prisma.studioProject.update({ where: { id: project.id }, data: { thumbnailUrl: uploadedThumbnail } }) : project
    return NextResponse.json(
      { ok: true, project: projectView(persistedProject, true), previewSaved: Boolean(uploadedThumbnail) },
      { headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization' } },
    )
  } catch (error) {
    const meta = projectMetadata(data)
    console.error('[BEETHOVEN_CLOUD_SAVE_FAILED]', JSON.stringify({
      userId: guard.user.id,
      width: meta?.width ?? null,
      height: meta?.height ?? null,
      payloadSize: rawText.length,
      errorCode: error instanceof Error ? error.name : 'UNKNOWN',
      errorMessage: error instanceof Error ? error.message : String(error),
    }))
    return errorResponse('DB_SAVE_FAILED', '云端存档失败，请稍后重试', 500)
  }
}
