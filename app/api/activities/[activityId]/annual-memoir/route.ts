import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { generateMemoir, readMemoir } from '@/lib/annual-memoir-report'
import { getCurrentUser } from '@/lib/auth'
import { hasValidRequestOrigin } from '@/lib/security'

type Context = { params: Promise<{ activityId: string }> }
const headers = { 'Cache-Control': 'private, no-store' }
const transientCodes = new Set(['P2024', 'P2028', 'P2034'])

export async function GET(_request: Request, { params }: Context) {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ code: 'UNAUTHENTICATED' }, { headers, status: 401 })
  const snapshot = await readMemoir((await params).activityId, user.id)
  return NextResponse.json({ snapshot: snapshot && { payload: snapshot.payload } }, { headers })
}

export async function POST(request: Request, { params }: Context) {
  if (!hasValidRequestOrigin(request)) return NextResponse.json({ code: 'FORBIDDEN' }, { headers, status: 403 })
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ code: 'UNAUTHENTICATED' }, { headers, status: 401 })
  const body = await request.json().catch(() => null)
  if (body?.confirmed !== true) return NextResponse.json({ code: 'CONFIRMATION_REQUIRED' }, { headers, status: 400 })
  const { activityId } = await params
  const startedAt = Date.now()
  try {
    const snapshot = await generateMemoir(activityId, user.id)
    if (!snapshot) return NextResponse.json({ code: 'REPORT_UNAVAILABLE' }, { headers, status: 409 })
    return NextResponse.json({ snapshot: { payload: snapshot.payload } }, { headers })
  } catch (error) {
    const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : null
    const busy = code !== null && transientCodes.has(code)
    console.error('[annual-memoir.generate]', {
      category: busy ? 'busy' : 'failed', code, durationMs: Date.now() - startedAt,
    })
    return NextResponse.json({ code: busy ? 'REPORT_BUSY' : 'REPORT_GENERATION_FAILED' }, {
      headers: busy ? { ...headers, 'Retry-After': '3' } : headers,
      status: busy ? 503 : 500,
    })
  }
}
