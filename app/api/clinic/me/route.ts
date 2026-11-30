import { clinicErrorResponse, clinicOk } from '@/lib/clinic-api'
import { getClinicMe } from '@/lib/clinic-service'
import { requireRequestUser } from '@/lib/security'

export async function GET(request: Request) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  try {
    return clinicOk(await getClinicMe(guard.user.id))
  } catch (error) {
    return clinicErrorResponse(error)
  }
}
