const CLINIC_DISPLAY_HEADER = 'x-ecfc-clinic-presentation'

// This is only a Web rendering preference. App clients retain the original
// response and all authentication, permissions and business rules are unchanged.
export const clinicWebDisplayHeaders = { [CLINIC_DISPLAY_HEADER]: 'compact-web' } as const

export function omitClinicDisplayBadges(request: Request) {
  return request.headers.get(CLINIC_DISPLAY_HEADER) === 'compact-web'
}
