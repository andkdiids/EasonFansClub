import { execFile } from 'node:child_process'
import { readFile, mkdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { createRequire } from 'node:module'
import { promisify } from 'node:util'
import type { BrowserContext } from 'playwright'

const run = promisify(execFile)

/**
 * Shared browser harness for the post-detail page.
 *
 * The page itself is a server component bound to Prisma, so the tests render the
 * *real* client components (`PostMediaCarousel`, `ImageViewer`, `UserDisplayName`,
 * the live-photo surface) inside the *real* production shell markup, with the
 * real stylesheet compiled by the project's own Tailwind pipeline. Nothing about
 * geometry is re-implemented in the fixture.
 */

const requireTsx = createRequire(createRequire(import.meta.url).resolve('tsx/package.json'))
const esbuild = requireTsx('esbuild') as {
  build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>
}

const TAILWIND_CLI = join(process.cwd(), 'node_modules/tailwindcss/lib/cli.js')

let cssPromise: Promise<string> | null = null

/** Compile `app/globals.css` exactly the way the app build does. */
export function productionCss(): Promise<string> {
  if (cssPromise) return cssPromise
  cssPromise = (async () => {
    const out = join(process.cwd(), 'artifacts/.cache/post-detail.css')
    await mkdir(dirname(out), { recursive: true })
    await run(process.execPath, [
      TAILWIND_CLI,
      '-i', 'app/globals.css',
      '-o', out,
      '--content', [
        'app/admin/avatar-frames/FrameEffectsEditor.tsx',
        'app/admin/avatar-frames/FrameEffectPngEditor.tsx',
        'app/admin/avatar-frames/AvatarFrameManager.tsx',
        // 帖子详情
        'app/posts/[postId]/page.tsx',
        'components/PostMediaCarousel.tsx',
        'components/ImageViewer.tsx',
        'components/activities/ActivityDetailView.tsx',
        'components/activities/SuggestionTopicPublic.tsx',
        'components/activities/SuggestionTopicAdmin.tsx',
        'components/activities/SuggestionTopicShared.tsx',
        'components/activities/ActivityLotteryPanel.tsx',
        'components/live-photo/LivePhotoSurface.tsx',
        'components/UserDisplayName.tsx',
        'components/ForumDiscoveryDetailTopbar.tsx',
        // 个人主页 V2 / 双向关注（ConfirmDialog 等 Tailwind 工具类必须参与编译，
        // 否则弹窗在夹具里退化成流内元素，点击层级会随字体度量漂移）。
        'components/profile/ProfileExperience.tsx',
        'components/HomeHero.tsx',
        'components/HomeLayoutSurface.tsx',
        'components/HomeAnywhereDoorMediaPreview.tsx',
        'components/HomeSpotlightCarousel.tsx',
        'components/ProfilePageSurface.tsx',
        'components/ProfileWall.tsx',
        'components/PublicUserModules.tsx',
        'components/ProfileBackgroundLikeControl.tsx',
        'components/FriendProfileActions.tsx',
        'components/FriendFollowButton.tsx',
        'components/ConfirmDialog.tsx',
        'components/SafeAvatar.tsx',
        'components/market/*.tsx',
        'components/PostRepliesSection.tsx',
        'components/PostCreateForm.tsx',
        'components/PostEditForm.tsx',
        'components/ContentImageUploader.tsx',
        'components/ImageEditor.tsx',
        'components/posts/PostMobileWorkflow.tsx',
        'components/posts/PostComposerHeader.tsx',
        'components/DraftLifecycleBox.tsx',
        'components/DraftBox.tsx',
        'components/posts/PostComposerPreview.tsx',
        'components/UserLocationPicker.tsx',
        'app/admin/feedback/AdminFeedbackPanel.tsx',
        'app/admin/user-rewards/UserRewardManager.tsx',
        'components/ui/Pagination.tsx',
        'components/ReplyLengthCounter.tsx',
        'app/notifications/NotificationsClient.tsx',
        'app/notifications/page.tsx',
        'components/NotificationReplyComposer.tsx',
        'components/ConfirmDialog.tsx',
        'app/registration-fee/RegistrationFeeHistoryClient.tsx',
        'components/RegistrationFeeHistoryDialog.tsx',
        'components/RegistrationFeeSourceSummary.tsx',
      ].join(','),
    ], { cwd: process.cwd(), maxBuffer: 32 * 1024 * 1024 })
    // The app layout loads this alongside globals.css. Fixtures mount the real
    // FriendDock without that layout, so include it in the same order here.
    const [base, swipe, editor] = await Promise.all([
      readFile(out, 'utf8'),
      readFile(join(process.cwd(), 'app/friend-swipe-pager.css'), 'utf8'),
      readFile(join(process.cwd(), 'app/image-editor.css'), 'utf8'),
    ])
    return [base, swipe, editor].join('\n')
  })()
  return cssPromise
}

export type FixtureBundle = { js: string; css: string }

/**
 * Bundle a fixture entry (TSX) plus every CSS Module it imports. Class names are
 * mapped one-to-one (`styles.panel` → `panel`) and the module stylesheet is
 * injected verbatim, so computed styles match production selectors.
 */
export async function buildFixtureBundle(entry: string, sourceOverrides: ReadonlyMap<string, string> = new Map()): Promise<FixtureBundle> {
  const modules: string[] = []
  const result = await esbuild.build({
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: entry },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    alias: {
      '@': process.cwd(),
      'next/link': './tests/fixtures/memoir-browser-link.tsx',
      'next/navigation': './tests/fixtures/next-navigation-stub.ts',
    },
    define: {
      'process.env.NODE_ENV': '"production"',
      'process.env.SHUN_ITEMS_ENABLED': '"true"',
    },
    banner: { js: 'var process = { env: { NODE_ENV: "production", SHUN_ITEMS_ENABLED: "true" } };' },
    plugins: [{
      name: 'css-modules',
      setup(build: { onLoad(options: { filter: RegExp }, callback: (args: { path: string }) => Promise<unknown>): void }) {
        if (sourceOverrides.size) {
          build.onLoad({ filter: /\.[cm]?tsx?$/ }, async (args) => {
            const source = sourceOverrides.get(args.path)
            return source === undefined ? undefined : { contents: source, loader: args.path.endsWith('.tsx') ? 'tsx' : 'ts', resolveDir: dirname(args.path) }
          })
        }
        build.onLoad({ filter: /\.module\.css$/ }, async (args) => {
          modules.push(await readFile(args.path, 'utf8'))
          return {
            contents: 'export default new Proxy({}, { get: (_t, key) => (typeof key === "string" ? key : "") })',
            loader: 'js',
          }
        })
      },
    }],
  })
  return { js: result.outputFiles[0].text, css: modules.join('\n') }
}

/** Serve one self-contained HTML document (production stylesheet + a root node). */
export async function serveShell(context: BrowserContext, css: string) {
  await context.route('http://post-qa.test/', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">`
      + `<meta name="viewport" content="width=device-width,initial-scale=1">`
      + `<style>${css}</style><style>html,body{margin:0;padding:0}</style></head>`
      + `<body><div id="root"></div></body></html>`,
  }))
}
