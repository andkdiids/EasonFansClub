import { fileURLToPath } from 'node:url'
import path from 'node:path'

export function assertReleaseMainBranch({ branch, expectedSha, ref }) {
  if (ref !== 'refs/heads/main') throw new Error('RELEASE_WORKFLOW_REQUIRES_MAIN')
  if (!branch || branch.name !== 'main' || branch.protected !== true) {
    throw new Error('MAIN_BRANCH_PROTECTION_REQUIRED')
  }
  if (!/^[0-9a-f]{40}$/.test(expectedSha ?? '') || branch.commit?.sha !== expectedSha) {
    throw new Error('MAIN_BRANCH_MOVED_OR_SHA_INVALID')
  }
  return { protected: true, sha: branch.commit.sha }
}

export async function verifyReleaseMainBranch({
  apiUrl = process.env.GITHUB_API_URL,
  repository = process.env.GITHUB_REPOSITORY,
  token = process.env.GITHUB_TOKEN,
  expectedSha = process.env.GITHUB_SHA,
  ref = process.env.GITHUB_REF,
  fetchImpl = fetch,
} = {}) {
  if (!apiUrl || repository !== 'andkdiids/EasonFansClub' || !token) {
    throw new Error('GITHUB_RELEASE_CONTEXT_INCOMPLETE')
  }

  const url = new URL(`${apiUrl}/repos/${repository}/branches/main`)
  const transientCodes = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'])
  const tlsCodes = new Set(['ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN'])
  let branch
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let response
    try {
      response = await fetchImpl(url, {
        headers: {
          accept: 'application/vnd.github+json', authorization: `Bearer ${token}`,
          'x-github-api-version': '2022-11-28',
        },
        signal: AbortSignal.timeout(15_000),
      })
    } catch (error) {
      const timeout = error?.name === 'TimeoutError' || error?.name === 'AbortError'
      const code = typeof error?.cause?.code === 'string' ? error.cause.code : ''
      const diagnostic = timeout ? 'TIMEOUT' : transientCodes.has(code) || tlsCodes.has(code) ? code : 'NETWORK_ERROR'
      if (attempt < 2 && (timeout || transientCodes.has(code))) {
        await new Promise(resolve => setTimeout(resolve, 100 * (attempt + 1)))
        continue
      }
      // Never include the raw error message, URL, headers or token in logs.
      throw new Error(`MAIN_BRANCH_PROTECTION_LOOKUP_FAILED:${diagnostic}`)
    }
    if (!response.ok) {
      const status = Number(response.status)
      if (attempt < 2 && (status === 429 || (status >= 500 && status <= 599))) {
        await new Promise(resolve => setTimeout(resolve, 100 * (attempt + 1)))
        continue
      }
      const remaining = response.headers?.get?.('x-ratelimit-remaining') ?? ''
      const reset = response.headers?.get?.('x-ratelimit-reset') ?? ''
      const rate = /^[0-9]{1,9}$/.test(remaining) && /^[0-9]{1,12}$/.test(reset)
        ? `:RATE_LIMIT_REMAINING_${remaining}:RESET_${reset}` : ''
      throw new Error(`MAIN_BRANCH_PROTECTION_LOOKUP_FAILED:HTTP_${status}${rate}`)
    }
    try { branch = await response.json() } catch {
      throw new Error('MAIN_BRANCH_PROTECTION_LOOKUP_FAILED:INVALID_JSON')
    }
    break
  }

  return assertReleaseMainBranch({ branch, expectedSha, ref })
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  verifyReleaseMainBranch()
    .then(({ sha }) => console.log(`MAIN_BRANCH_PROTECTION=VERIFIED\nMAIN_SHA=${sha}`))
    .catch((error) => {
      console.error(error instanceof Error ? error.message : 'MAIN_BRANCH_PROTECTION_LOOKUP_FAILED')
      process.exitCode = 1
    })
}
