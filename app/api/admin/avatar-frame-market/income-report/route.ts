import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/security'
import { prisma } from '@/lib/prisma'
import { FrameMarketError } from '@/lib/avatar-frame-market'
import { creatorIncomeReportCsv, creatorIncomeReportFilters, readCreatorIncomeReport } from '@/lib/frame-creator-admin-income'

const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request) {
 const guard = await requireAdmin('avatar_frame_manage')
 if (!guard.user) return guard.response
 try {
  const filters=creatorIncomeReportFilters(new URL(request.url).searchParams)
  const report=await readCreatorIncomeReport(prisma,filters)
  if(filters.format==='csv') return new Response(creatorIncomeReportCsv(report.rows),{headers:{
   ...headers,'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="creator-${filters.kind}-${filters.from}.csv"`,
  }})
  return NextResponse.json(report,{headers})
 } catch (error) {
  return NextResponse.json({code:error instanceof FrameMarketError?error.code:'CREATOR_INCOME_REPORT_UNAVAILABLE'},
   {status:error instanceof FrameMarketError?error.status:503,headers})
 }
}
