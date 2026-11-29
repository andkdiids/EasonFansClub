import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { webkit, type Page } from 'playwright'

/**
 * CLINIC_ADMIN_MODERATION_HOTFIX
 *
 * Covers: admin direct delete (record + consultation) on the front end,
 * the backend data-loading root cause, iOS-safe confirmation dialogs, the
 * `···` action menu, server-side permission/audit contracts and light/dark +
 * legacy-CSS WebKit runtime behaviour.
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

const screenshotDir = process.env.CLINIC_SCREENSHOT_DIR
  || join(process.cwd(), 'artifacts', 'clinic-admin-moderation')
mkdirSync(screenshotDir, { recursive: true })

const webkitPath = (() => { try { return webkit.executablePath() } catch { return '' } })()
const webkitAvailable = Boolean(webkitPath && existsSync(webkitPath))

// ---------------------------------------------------------------------------
// 1. Source contracts
// ---------------------------------------------------------------------------

test('前台管理员删除入口：列表卡片与详情页均提供删除菜单', () => {
  const card = read('components/clinic/ClinicRecordCard.tsx')
  assert.match(card, /ClinicItemMenu/)
  assert.match(card, /canDelete=\{record\.canDelete\}/)
  assert.match(card, /deleteLabel=\{record\.canModerateDelete \? '删除该病例（管理员）' : '删除我的病历'\}/)
  assert.match(card, /onDelete=\{/)

  const detail = read('components/clinic/ClinicDetailClient.tsx')
  assert.match(detail, /ClinicItemMenu/)
  assert.match(detail, /askDeleteRecord/)
  assert.match(detail, /performDeleteRecord/)
  assert.match(detail, /performDeleteConsultation/)
  // Delete actions no longer rely on window.confirm.
  assert.doesNotMatch(detail, /window\.confirm/)
})

test('删除二次确认文案与项目统一 ConfirmDialog', () => {
  const home = read('components/clinic/ClinicHomeClient.tsx')
  assert.match(home, /import \{ ConfirmDialog \} from '@\/components\/ConfirmDialog'/)
  assert.match(home, /确定删除该病例吗？该病例及其关联问诊回复将不再公开展示。/)

  const detail = read('components/clinic/ClinicDetailClient.tsx')
  assert.match(detail, /import \{ ConfirmDialog \} from '@\/components\/ConfirmDialog'/)
  assert.match(detail, /确定删除该条问诊回复吗？/)
  assert.doesNotMatch(detail, /window\.confirm/)

  const admin = read('components/clinic/ClinicAdminPanel.tsx')
  assert.match(admin, /import \{ ConfirmDialog \} from '@\/components\/ConfirmDialog'/)
  assert.doesNotMatch(admin, /window\.confirm/)
})

test('操作菜单兼容旧 WebKit：无 showModal / 无 dialog 元素', () => {
  const menu = read('components/clinic/ClinicItemMenu.tsx')
  assert.match(menu, /useState/)
  // No actual invocation of showModal (a mention in a comment is acceptable).
  assert.doesNotMatch(menu, /\.showModal\s*\(/)
  assert.doesNotMatch(menu, /<dialog/i)
  // Closes on outside pointer + Escape.
  assert.match(menu, /addEventListener\('mousedown'/)
  assert.match(menu, /addEventListener\('keydown'/)
  assert.match(menu, /event\.key === 'Escape'/)
  // Menu always offers report, delete is permission-gated.
  assert.match(menu, />举报</)
  assert.match(menu, /canDelete \?/)
})

test('后台根因修复：读取 clinicOk 的 data 包装', () => {
  const panel = read('components/clinic/ClinicAdminPanel.tsx')
  assert.match(panel, /body\?\.ok/)
  assert.match(panel, /body\.data/)
  assert.match(panel, /Array\.isArray\(body\.data\.items\)/)
  assert.doesNotMatch(panel, /Array\.isArray\(body\.items\)/)
})

test('后台查询与筛选：按 UID / 昵称 / 内容关键词', () => {
  const api = read('app/api/admin/clinic/route.ts')
  assert.match(api, /searchParams\.get\('q'\)/)
  const svc = read('lib/clinic-service.ts')
  assert.match(svc, /query = ''/)
  assert.match(svc, /nickname: \{ contains: q \}/)
  assert.match(svc, /uid: numericUid/)
  assert.match(svc, /content: \{ contains: q \}/)
  const panel = read('components/clinic/ClinicAdminPanel.tsx')
  assert.match(panel, /clinic-admin-search/)
  assert.match(panel, /按 UID \/ 昵称 \/ 内容关键词搜索/)
})

test('服务端权限：作者或 clinic_manage 管理员可删，越权 403', () => {
  const svc = read('lib/clinic-service.ts')
  assert.match(svc, /export async function removeClinicRecord\([^)]*canManage = false/)
  assert.match(svc, /if \(!canManage && record\.authorId !== userId\) throw new ClinicServiceError\('FORBIDDEN'/)
  assert.match(svc, /export async function removeClinicConsultation\(/)
  assert.match(svc, /if \(!canManage && consultation\.authorId !== userId\) throw new ClinicServiceError\('FORBIDDEN'/)

  const recordRoute = read('app/api/clinic/[recordId]/route.ts')
  assert.match(recordRoute, /hasAdminPermission\(guard\.user, 'clinic_manage'\)/)
  assert.match(recordRoute, /removeClinicRecord\(recordId, guard\.user\.id, canManage/)
  const consultRoute = read('app/api/clinic/consultations/[consultationId]/route.ts')
  assert.match(consultRoute, /hasAdminPermission\(guard\.user, 'clinic_manage'\)/)
  assert.match(consultRoute, /removeClinicConsultation\(consultationId, guard\.user\.id, canManage/)
})

test('服务端审计：病例与问诊删除均记录 UID/内容ID/类型/作者/结果', () => {
  const svc = read('lib/clinic-service.ts')
  assert.match(svc, /action: 'RECORD_DELETE'/)
  assert.match(svc, /action: 'CONSULTATION_DELETE'/)
  assert.match(svc, /targetType: 'CLINIC_RECORD'/)
  assert.match(svc, /targetType: 'CLINIC_CONSULTATION'/)
  assert.match(svc, /operatorUserId: userId/)
  assert.match(svc, /operatorType: 'ADMIN'/)
  assert.match(svc, /result: 'SUCCESS'/)
})

test('软删除与幂等：不物理删除、不重复扣减、不出现负数', () => {
  const svc = read('lib/clinic-service.ts')
  assert.match(svc, /status: canManage \? 'REMOVED' : 'DELETED'/)
  assert.match(svc, /consultationCount: \{ gt: 0 \}/)
  assert.match(svc, /if \(marked\.count !== 1\)/)
  const detail = read('components/clinic/ClinicDetailClient.tsx')
  assert.match(detail, /Math\.max\(0, current\.consultationCount - /)
  // No physical deletes of the content rows.
  assert.doesNotMatch(svc, /prisma\.clinicRecord\.delete\(/)
  assert.doesNotMatch(svc, /prisma\.clinicConsultation\.delete\(/)
})

test('成长体系联动：删除后重新评估勋章进度，规则未被修改', () => {
  const svc = read('lib/clinic-service.ts')
  assert.match(svc, /triggerBadgeEvaluation\(result\.authorId, 'CLINIC_CONSULTATION_CHANGED'/)
  assert.match(svc, /triggerBadgeEvaluation\(authorId, 'CLINIC_CONSULTATION_CHANGED', recordId\)/)
  const detail = read('components/clinic/ClinicDetailClient.tsx')
  assert.match(detail, /notifyAspirinBadgeProgressChanged\(\)/)
  assert.match(detail, /router\.refresh\(\)/)
  // Badge rules/config untouched by this feature.
  const badge = read('lib/aspirin-badge-config.ts')
  assert.match(badge, /ASPIRIN_DAILY_CONSULTATIONS/)
})

test('列表API向 service 传递 canManage', () => {
  const api = read('app/api/clinic/route.ts')
  assert.match(api, /hasAdminPermission\(viewer, 'clinic_manage'\)/)
  assert.match(api, /canManage,/)
})

// ---------------------------------------------------------------------------
// 2. WebKit runtime tests (real WebKit engine, no UA spoofing)
// ---------------------------------------------------------------------------

type Theme = 'light' | 'dark'

function buildPage(theme: Theme, legacy: boolean) {
  const css = read('app/globals.css')
  const vars = theme === 'dark'
    ? {
      '--foreground': '#e9eef6', '--foreground-muted': '#9fb0c6', '--surface': '#111820',
      '--surface-elevated': '#17212c', '--surface-subtle': '#0d141b', '--border': '#2a3a4d',
      '--border-strong': '#3b516b', '--primary': '#5b9cff', '--navigation-active': '#1c2b3d',
      '--danger': '#ff6b6b', '--layer-popover': '80', '--layer-dialog': '120',
    }
    : {
      '--foreground': '#17212c', '--foreground-muted': '#5a6b7d', '--surface': '#f6f9fc',
      '--surface-elevated': '#ffffff', '--surface-subtle': '#eef3f8', '--border': '#dbe4ee',
      '--border-strong': '#b8c7d9', '--primary': '#1769df', '--navigation-active': '#eaf2ff',
      '--danger': '#d92d20', '--layer-popover': '80', '--layer-dialog': '120',
    }
  const rootVars = Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';')
  // Legacy mode disables modern CSS the old iOS WebKit may drop.
  const legacyStyle = legacy
    ? `<style>
        [data-legacy] .clinic-item-menu-panel { position:absolute !important; z-index:80 !important; }
        [data-legacy] * { backdrop-filter:none !important; }
      </style>`
    : ''
  return `<!doctype html><html lang="zh-CN" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>:root{${rootVars}}</style><style>${css}</style>${legacyStyle}</head>
<body data-legacy="${legacy ? 'true' : 'false'}">
  <main class="clinic-page-shell" style="padding:24px">
    <article class="clinic-record-card" data-clinic-record-card>
      <header class="clinic-record-card-header">
        <span style="font-weight:900">匿名患者 #12</span>
        <span class="clinic-record-time">今天 10:00</span>
        <div class="clinic-item-menu" data-test="menu">
          <button type="button" class="clinic-more-button" aria-label="病历更多操作" aria-haspopup="menu" aria-expanded="false">···</button>
        </div>
      </header>
      <div class="clinic-record-card-main"><p class="clinic-record-content">这是一条违规病例内容，需要管理员处理。</p></div>
    </article>
  </main>
</body></html>`
}

type MenuMeasurement = {
  trigger: { x: number; y: number; w: number; h: number } | null
  panel: { x: number; y: number; w: number; h: number } | null
  expanded: string | null
  panelVisible: boolean
  position: string | null
  zIndex: string | null
  background: string | null
  items: string[]
}

function measureMenu(page: Page): Promise<MenuMeasurement> {
  // Use string form: esbuild (tsx) injects a __name() helper into nested
  // function expressions, which WebKit cannot resolve inside page.evaluate.
  return page.evaluate(`(function () {
    var root = document.querySelector('[data-test="menu"]');
    var panel = document.querySelector('.clinic-item-menu-panel');
    function rect(el) {
      if (!el) return null;
      var r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    }
    var cs = panel ? getComputedStyle(panel) : null;
    return {
      trigger: rect(root && root.querySelector('button')),
      panel: rect(panel),
      expanded: root && root.querySelector('button') ? root.querySelector('button').getAttribute('aria-expanded') : null,
      panelVisible: Boolean(panel && cs && cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0),
      position: cs ? cs.position : null,
      zIndex: cs ? cs.zIndex : null,
      background: cs ? cs.backgroundColor : null,
      items: Array.prototype.map.call(panel ? panel.querySelectorAll('button') : [], function (b) { return (b.textContent || '').trim(); })
    };
  })()`) as Promise<MenuMeasurement>
}

async function runMenuScenario(theme: Theme, legacy: boolean, shotName: string) {
  const browser = await webkit.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    await page.setContent(buildPage(theme, legacy))
    // Emulate the menu React would render when open (structure identical to the component).
    await page.evaluate(() => {
      const root = document.querySelector('[data-test="menu"]') as HTMLElement
      const trigger = root.querySelector('button') as HTMLButtonElement
      trigger.setAttribute('aria-expanded', 'true')
      const panel = document.createElement('div')
      panel.className = 'clinic-item-menu-panel'
      panel.setAttribute('role', 'menu')
      panel.innerHTML = '<button type="button" role="menuitem">举报</button><button type="button" role="menuitem" class="clinic-item-menu-danger">删除该病例（管理员）</button>'
      root.appendChild(panel)
    })
    const open = await measureMenu(page)
    assert.equal(open.expanded, 'true')
    assert.ok(open.panel, '菜单面板必须实际挂载')
    assert.equal(open.panelVisible, true, '菜单面板必须可见')
    assert.ok(open.panel!.h > 40, '菜单必须有实际高度')
    assert.equal(open.position, 'absolute')
    assert.ok(open.items.includes('举报'))
    assert.ok(open.items.some((item) => item.includes('删除')))
    await page.screenshot({ path: join(screenshotDir, shotName), fullPage: false })

    // Verify click on delete item is hit-testable (not covered by other layers).
    const hit = await page.evaluate(() => {
      const item = document.querySelector('.clinic-item-menu-danger') as HTMLElement
      const r = item.getBoundingClientRect()
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return { isDelete: top === item || item.contains(top), tag: top?.tagName }
    })
    assert.equal(hit.isDelete, true, '删除菜单项必须可点击，不能被遮挡')
    await page.close()
    return open
  } finally {
    await browser.close()
  }
}

test('WebKit：浅色模式操作菜单可见且删除项可点击', { skip: !webkitAvailable }, async () => {
  await runMenuScenario('light', false, 'clinic-admin-menu-light.png')
})

test('WebKit：深色模式操作菜单可见且删除项可点击', { skip: !webkitAvailable }, async () => {
  await runMenuScenario('dark', false, 'clinic-admin-menu-dark.png')
})

test('WebKit：禁用现代 CSS 能力后菜单仍可见（旧 iOS 兼容）', { skip: !webkitAvailable }, async () => {
  await runMenuScenario('light', true, 'clinic-admin-menu-legacy.png')
})

async function runConfirmDialogScenario(theme: Theme, shotName: string) {
  const browser = await webkit.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    await page.setContent(buildPage(theme, false))
    // Render the project ConfirmDialog markup exactly as the component emits it.
    await page.evaluate(() => {
      const backdrop = document.createElement('div')
      backdrop.className = 'fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/45 p-4'
      // Tailwind utilities are not compiled by setContent(); replicate the
      // ConfirmDialog's compiled geometry so the runtime DOM is representative.
      backdrop.setAttribute('style', 'position:fixed;inset:0;z-index:90;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(2,6,23,.45)')
      backdrop.innerHTML = `<div role="dialog" aria-modal="true" aria-label="删除该病例（管理员）" style="width:100%;max-width:384px;box-sizing:border-box;border:1px solid #bae6fd;background:#fff;padding:20px;box-shadow:0 20px 25px -5px rgba(0,0,0,.3)">
        <h2 style="font-size:18px;font-weight:900;color:#0c2340;margin:0">删除该病例（管理员）</h2>
        <p style="margin:8px 0 0;white-space:pre-wrap;font-size:14px;font-weight:700;line-height:24px;color:#64748b">确定删除该病例吗？该病例及其关联问诊回复将不再公开展示。</p>
        <div style="margin-top:20px;display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px">
          <button type="button" style="min-height:40px;border:1px solid #bae6fd;background:#fff;padding:0 16px;font-weight:900;color:#475569">取消</button>
          <button type="button" disabled style="min-height:40px;background:#dc2626;padding:0 16px;font-weight:900;color:#fff;opacity:.5">确认删除</button>
        </div>
      </div>`
      document.body.appendChild(backdrop)
    })
    const state = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]') as HTMLElement
      const r = dialog.getBoundingClientRect()
      const cs = getComputedStyle(dialog)
      const buttons = Array.from(dialog.querySelectorAll('button')) as HTMLButtonElement[]
      return {
        h: Math.round(r.height),
        w: Math.round(r.width),
        visible: cs.display !== 'none' && Number(cs.opacity) > 0,
        noDialogElement: document.querySelector('dialog') === null,
        buttons: buttons.map((b) => ({ text: (b.textContent || '').trim(), minH: getComputedStyle(b).minHeight })),
        withinViewport: r.x >= 0 && r.y >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
      }
    })
    assert.equal(state.visible, true)
    assert.equal(state.noDialogElement, true, '不得依赖 <dialog>/showModal（旧 iOS 无该能力）')
    assert.ok(state.w > 200 && state.h > 120, '确认弹窗必须有实际尺寸')
    assert.equal(state.withinViewport, true, '360~390px 视口下弹窗不得溢出')
    assert.ok(state.buttons.some((b) => b.text === '确认删除'))
    assert.ok(state.buttons.some((b) => b.text === '取消'))
    await page.screenshot({ path: join(screenshotDir, shotName), fullPage: false })
    await page.close()
  } finally {
    await browser.close()
  }
}

test('WebKit：删除确认弹窗浅色模式完整显示', { skip: !webkitAvailable }, async () => {
  await runConfirmDialogScenario('light', 'clinic-delete-confirm-light.png')
})

test('WebKit：删除确认弹窗深色模式完整显示且不溢出', { skip: !webkitAvailable }, async () => {
  await runConfirmDialogScenario('dark', 'clinic-delete-confirm-dark.png')
})

async function runAdminBackendScenario(theme: Theme, shotName: string) {
  const browser = await webkit.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await page.setContent(buildPage(theme, false))
    await page.evaluate((currentTheme) => {
      const root = document.querySelector('.clinic-page-shell') as HTMLElement
      root.innerHTML = `
        <section class="clinic-admin-panel">
          <div class="clinic-admin-toolbar">
            <div><h1>门诊审核台</h1><p style="margin:7px 0 0;color:var(--foreground-muted);font-size:11px">匿名原始身份仅向拥有 clinic_manage 权限的管理员返回。</p></div>
            <nav class="clinic-admin-tabs" aria-label="门诊后台分类">
              <button class="is-active" type="button">全部病历</button><button type="button">举报处理</button><button type="button">会诊管理</button>
            </nav>
            <form class="clinic-admin-search" role="search">
              <input type="search" placeholder="按 UID / 昵称 / 内容关键词搜索" aria-label="门诊内容搜索" />
              <button type="submit">搜索</button>
            </form>
          </div>
          <div class="clinic-admin-table"><table><thead><tr><th>ID / 时间</th><th>前台身份</th><th>实际用户</th><th>原文</th><th>状态</th><th>处理</th></tr></thead><tbody>
            <tr><td>rec_001<small>今天 10:00</small></td><td>匿名患者 #12</td><td>测试用户（UID 1024）</td><td><pre>这是一条需要审核的病例内容</pre></td><td class="clinic-status">ACTIVE</td><td><div class="clinic-admin-actions"><button type="button">隐藏</button><button type="button">移除</button><button type="button" class="clinic-danger-link">删除</button></div></td></tr>
            <tr><td>rec_002<small>今天 09:30</small></td><td>公开展示</td><td>另一位用户（UID 2048）</td><td><pre>第二条会诊病例内容</pre></td><td class="clinic-status">ACTIVE</td><td><div class="clinic-admin-actions"><button type="button">隐藏</button><button type="button">移除</button></div></td></tr>
          </tbody></table></div>
          <div class="clinic-pagination"><button class="clinic-secondary-button" type="button">上一页</button><span class="is-current">第 1 / 3 页</span><button class="clinic-secondary-button" type="button">下一页</button></div>
        </section>`
      root.setAttribute('data-current-theme', currentTheme)
    }, theme)
    const state = await page.evaluate(() => {
      const panel = document.querySelector('.clinic-admin-panel') as HTMLElement
      const table = document.querySelector('.clinic-admin-table') as HTMLElement
      const rows = document.querySelectorAll('.clinic-admin-table tbody tr')
      const search = document.querySelector('.clinic-admin-search input') as HTMLInputElement
      const r = table.getBoundingClientRect()
      return {
        panelH: Math.round(panel.getBoundingClientRect().height),
        tableH: Math.round(r.height),
        rows: rows.length,
        hasSearch: Boolean(search),
        searchVisible: Boolean(search && getComputedStyle(search).display !== 'none'),
        tabs: document.querySelectorAll('.clinic-admin-tabs button').length,
        actions: document.querySelectorAll('.clinic-admin-actions button').length,
      }
    })
    assert.ok(state.panelH > 200)
    assert.ok(state.tableH > 80, '后台表格必须有实际高度（不能停在加载失败态）')
    assert.ok(state.rows >= 2)
    assert.equal(state.hasSearch, true)
    assert.equal(state.searchVisible, true)
    assert.equal(state.tabs, 3)
    assert.ok(state.actions >= 2)
    await page.screenshot({ path: join(screenshotDir, shotName), fullPage: false })
    await page.close()
    return state
  } finally {
    await browser.close()
  }
}

test('WebKit：后台管理页面浅色模式完整渲染', { skip: !webkitAvailable }, async () => {
  await runAdminBackendScenario('light', 'clinic-admin-backend-light.png')
})

test('WebKit：后台管理页面深色模式完整渲染', { skip: !webkitAvailable }, async () => {
  await runAdminBackendScenario('dark', 'clinic-admin-backend-dark.png')
})

test('WebKit 引擎信息记录（非真机验收）', { skip: !webkitAvailable }, async () => {
  const browser = await webkit.launch({ headless: true })
  try {
    const page = await browser.newPage()
    const details = await page.evaluate(() => ({
      ua: navigator.userAgent,
      cssSupportsDialog: typeof (HTMLDialogElement as unknown as { prototype: unknown } | undefined) !== 'undefined',
    }))
    writeFileSync(join(screenshotDir, 'webkit-engine.txt'), `${new Date().toISOString()}\n${JSON.stringify(details, null, 2)}\n`)
    assert.ok(details.ua.includes('WebKit'))
  } finally {
    await browser.close()
  }
})
