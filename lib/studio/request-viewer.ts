import { resolveRequestAuth } from '@/lib/security'

// A truly credential-free public request has no personalized state. An
// Authorization header, even malformed, is always resolved exclusively by
// the common guard. Browser Cookie requests retain the existing session path.
export async function resolveStudioViewer(request: Request) {
  if (!request.headers.has('authorization') && !request.headers.has('cookie')) {
    return { user: null, response: null }
  }
  return resolveRequestAuth(request)
}
