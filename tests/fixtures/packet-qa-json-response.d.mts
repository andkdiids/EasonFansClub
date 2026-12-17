export function qaJsonResponse(send: () => Promise<Response>): Promise<{
  ms: number
  status: number
  retry: string | null
  admission: string | null
  issue: string | null
  json: { code?: string; count?: number; id?: string; pointsAmount?: number }
}>
