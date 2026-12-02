import { clinicErrorResponse, clinicOk } from '@/lib/clinic-api'
import { resolveRequestAuth } from '@/lib/security'
import { getClinicDailyReport } from '@/lib/clinic-service'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export async function GET(request: Request) {
  try {
    const auth = await resolveRequestAuth(request)
    if (auth.response) return auth.response
    return clinicOk(await getClinicDailyReport())
  } catch (error) {
    return clinicErrorResponse(error)
  }
}
