import { NextResponse } from 'next/server'
import {
  getRegistrationFeeHistory,
  REGISTRATION_FEE_HISTORY_PAGE_SIZE,
  type RegistrationFeeHistoryRange,
  RegistrationFeeHistoryQueryError,
} from '@/lib/registration-fee'
import { requireRequestUser, unauthenticatedResponse } from '@/lib/security'
import { isRegistrationFeeCategoryFilter } from '@/lib/registration-fee-constants'

export const dynamic = 'force-dynamic'

const privateNoStoreHeaders = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie' }
const registrationFeeHistoryRanges = new Set<RegistrationFeeHistoryRange>(['all', 'today', 'yesterday', 'week', 'date'])

export async function GET(request: Request) {
  const guard = await requireRequestUser(request)
  const user = guard.user
  if (!user) return guard.response.status === 401
    ? unauthenticatedResponse('请先登录后查看挂号费记录', privateNoStoreHeaders)
    : guard.response

  const { searchParams } = new URL(request.url)
  const rawRange = searchParams.get('range') || 'all'
  const category = searchParams.get('category') ?? 'all'
  const summary = searchParams.get('summary')
  if (!registrationFeeHistoryRanges.has(rawRange as RegistrationFeeHistoryRange) || !isRegistrationFeeCategoryFilter(category)
    || (summary !== null && summary !== '0' && summary !== '1')) {
    return NextResponse.json({ ok: false, message: '挂号费记录筛选条件无效' }, { status: 400, headers: privateNoStoreHeaders })
  }

  try {
    const recordId=searchParams.get('record')
    const page=Number(searchParams.get('page') || 1)
    // Legacy Web/App sends only range/page/pageSize/date. Preserve its original
    // owner-scoped count/list cost, including the first page. New Web asks for
    // the full breakdown explicitly; typed page 1 remains convenient for callers.
    const includeSummary=summary==='1'||(summary===null&&searchParams.has('category')&&!(page>1))
    const implicitCountOnly=summary===null&&!includeSummary
    const data = await getRegistrationFeeHistory(user.id, {
      recordId,
      page,
      pageSize: Math.min(Number(searchParams.get('pageSize') || REGISTRATION_FEE_HISTORY_PAGE_SIZE), 50),
      range: rawRange as RegistrationFeeHistoryRange,
      dateKey: searchParams.get('date') || undefined,
      category,
      asOf: searchParams.get('asOf') ?? (implicitCountOnly?new Date().toISOString():undefined),
      includeSummary,
    })
    return NextResponse.json({ ok: true, data }, { headers: privateNoStoreHeaders })
  } catch (error) {
    if (error instanceof RegistrationFeeHistoryQueryError) {
      return NextResponse.json({ ok: false, message: '挂号费记录日期或筛选条件无效' }, { status: 400, headers: privateNoStoreHeaders })
    }
    throw error
  }
}
