import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin, rejectInvalidRequestOrigin } from '@/lib/security'
import { readFrameJson } from '@/lib/studio/frame-request'
import { FrameMarketError } from '@/lib/avatar-frame-market'
import { createFrameCreatorSalaryPolicy } from '@/lib/avatar-frame-creator-salary-job'

const headers = { 'Cache-Control': 'private, no-store' }

export async function GET() {
  const guard = await requireAdmin('avatar_frame_manage')
  if (!guard.user) return guard.response
  const [policies, tracking] = await Promise.all([
    prisma.frameCreatorSalaryPolicy.findMany({ orderBy: { version: 'desc' }, take: 25 }),
    prisma.frameSalaryEligibilityTracking.findUnique({ where: { id: 1 }, select: { coveredFrom: true } }),
  ])
  return NextResponse.json({ policies, tracking, workerEnabled: process.env.FRAME_CREATOR_WEEKLY_SALARY_V2 === '1' }, { headers })
}

export async function POST(request: Request) {
  const invalidOrigin = rejectInvalidRequestOrigin(request)
  if (invalidOrigin) return invalidOrigin
  const guard = await requireAdmin('avatar_frame_manage')
  if (!guard.user) return guard.response
  try {
    return NextResponse.json({ policy: await createFrameCreatorSalaryPolicy(guard.user.id, await readFrameJson(request)) }, { headers })
  } catch (error) {
    return NextResponse.json({ code: error instanceof FrameMarketError ? error.code : 'FRAME_SALARY_POLICY_SAVE_FAILED' },
      { status: error instanceof FrameMarketError ? error.status : 503, headers })
  }
}
