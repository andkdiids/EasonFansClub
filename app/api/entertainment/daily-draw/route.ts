import { after } from 'next/server'
import { triggerBadgeEvaluation } from '@/lib/badge-rule-engine'
import { dailyMutationAdmission } from '@/lib/daily-mutation-admission'
import { NextResponse } from 'next/server'
import { isAuthServiceUnavailableError } from '@/lib/auth'
import { getEntertainmentDailyDrawStatus, issueEntertainmentDailyDraw } from '@/lib/entertainment'
import { rejectInvalidRequestOrigin, requireRequestUser, unauthenticatedResponse } from '@/lib/security'

export const dynamic = 'force-dynamic'

function unauthorized() {
  return unauthenticatedResponse('请先登录后再抽取今日处方', undefined, { data: null, error: '请先登录后再抽取今日处方' })
}

function serviceError(error: unknown, operation: string) {
  console.error(`[entertainment.dailyDraw.${operation}]`, error)
  const unavailable = isAuthServiceUnavailableError(error)
  return NextResponse.json(
    {
      ok: false,
      data: null,
      error: unavailable ? '登录服务暂时不可用，请稍后再试' : '抽奖服务暂时不可用，请稍后再试',
    },
    { status: unavailable ? 503 : 500 },
  )
}

export async function GET(request: Request) {
  try {
    const guard = await requireRequestUser(request)
    if (!guard.user) return guard.response.status === 401 ? unauthorized() : guard.response
    const user = guard.user
    const data = await getEntertainmentDailyDrawStatus(user.id)
    return NextResponse.json({ ok: true, data, error: null })
  } catch (error) {
    return serviceError(error, 'get')
  }
}

export async function POST(request: Request) {
  const originError = rejectInvalidRequestOrigin(request)
  if (originError) {
    return NextResponse.json({ ok: false, data: null, error: '请求来源校验失败，请刷新页面后重试' }, { status: 403 })
  }

  try {
    const guard = await requireRequestUser(request)
    if (!guard.user) return guard.response.status === 401 ? unauthorized() : guard.response
    const user = guard.user
    const requestedAt=new Date()
    const releaseAdmission=await dailyMutationAdmission.acquire(request.signal)
    if(!releaseAdmission) return NextResponse.json({ok:false,data:null,error:'当前领取人数较多，请稍后再试',code:'DAILY_MUTATION_BUSY'},{status:503,headers:{'Retry-After':'2','Cache-Control':'no-store'}})
    try {
    const result = await issueEntertainmentDailyDraw(user.id,requestedAt)
    if (result.created) after(async () => { await triggerBadgeEvaluation(user.id, 'DAILY_PRESCRIPTION_CLAIMED', result.draw.id) })
    return NextResponse.json({
      ok: true,
      data: {
        ...result,
        todayDateKey: result.draw.dateKey,
        hasDrawn: true,
        remainingCount: 0,
      },
      error: null,
    })
    } finally { releaseAdmission() }
  } catch (error) {
    return serviceError(error, 'post')
  }
}
