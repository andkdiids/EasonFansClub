import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { normalizeAppPath } from 'next/dist/shared/lib/router/utils/app-paths'
import { getRouteRegex } from 'next/dist/shared/lib/router/utils/route-regex'
import { isCanonicalWebAccountPath } from './web-account-edge-admission'

export type WebAccountDocumentPaths = Readonly<{
  isPage: (pathname: string) => boolean
  isStaticAsset: (pathname: string) => boolean
}>

/** Compile only actual page entries, never route handlers or arbitrary paths. */
export function createWebAccountPageMatcher(appPaths: readonly string[]) {
  const exact = new Set<string>()
  const dynamic: RegExp[] = []
  for (const entry of appPaths) {
    if (!entry.endsWith('/page') || !entry.startsWith('/') || entry.split('/').some(s => s.startsWith('(..'))) continue
    const page = normalizeAppPath(entry)
    if (!isCanonicalWebAccountPath(page) || /^\/(?:api|_next)(?:\/|$)/.test(page)) continue
    if (page.includes('[')) dynamic.push(getRouteRegex(page).re)
    else exact.add(page)
  }
  return (pathname: string) => isCanonicalWebAccountPath(pathname) &&
    !/^\/(?:api|_next)(?:\/|$)/.test(pathname) &&
    (exact.has(pathname) || exact.has(pathname.replace(/\/$/, '') || '/') || dynamic.some(regex => regex.test(pathname)))
}

function sourcePages(directory: string, prefix = ''): string[] {
  const paths: string[] = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink() || entry.name.startsWith('_') || entry.name === 'api') continue
    if (entry.isDirectory()) paths.push(...sourcePages(resolve(directory, entry.name), prefix + '/' + entry.name))
    else if (entry.isFile() && /^page\.(?:tsx|ts|jsx|js)$/.test(entry.name)) paths.push(prefix + '/page')
  }
  return paths
}

const builtInAssets = new Set(['/favicon.ico', '/icon.png', '/apple-icon.png', '/manifest.webmanifest', '/robots.txt'])
const staticDirectories = new Set(['images','icons','fonts','decorations','badge-foil','easmusic','shun-master','text-covers','anywhere-door'])

/** Only shipped, regular image/font files. Exclude uploads, metadata/config,
 * symlinks and handlers, even where their URL could resemble a public image. */
function collectAssets(directory: string, prefix = '', paths = new Set<string>()) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory() && (prefix || staticDirectories.has(entry.name))) collectAssets(resolve(directory, entry.name), prefix + '/' + encodeURIComponent(entry.name), paths)
    else if (prefix && entry.isFile() && /\.(?:png|jpe?g|gif|webp|avif|ico|svg|woff2?|ttf|otf)$/i.test(entry.name)) {
      const pathname = prefix + '/' + encodeURIComponent(entry.name)
      if (isCanonicalWebAccountPath(pathname)) paths.add(pathname)
    }
  }
  return paths
}

export function loadWebAccountDocumentPaths(root: string, development = false): WebAccountDocumentPaths {
  const entries = development ? sourcePages(resolve(root, 'app')) :
    Object.keys(JSON.parse(readFileSync(resolve(root, '.next/server/app-paths-manifest.json'), 'utf8')) as Record<string, string>)
  const isPage = createWebAccountPageMatcher(entries)
  const assets = collectAssets(resolve(root, 'public'))
  return { isPage, isStaticAsset: (pathname) => builtInAssets.has(pathname) || assets.has(pathname) }
}
