import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { matchesTargetFriend } from '../lib/shun-friend-search'
import { mergeEcenterFeatureSettings } from '../lib/ecenter-features'

const client = () => readFileSync('app/shun-master/ShunMasterClient.tsx', 'utf8')
const box = () => readFileSync('app/shun-master/ShunItemBox.tsx', 'utf8')
const css = () => readFileSync('app/shun-master/shun.module.css', 'utf8')

test('匿名留言后的再顺一手走统一入口，先结束上一笔展示态再开新顺取', () => {
  const source = client()
  const start = source.slice(source.indexOf('async function startTake()'), source.indexOf('async function loadPickFriends'))
  assert.match(start, /if \(lock\.current \|\| busyRef\.current \|\| !status\?\.remaining \|\| !openNow\) return/)
  assert.match(start, /closeDialogSafely\(dialog\.current\)/, '必须先退出 top layer dialog')
  assert.match(start, /setResult\(undefined\)/, '必须结束上一笔结果展示')
  assert.match(start, /setStep\('result'\)/, '必须把步骤恢复为普通结果态')
  // 幂等、通知确认、锁都保留，不得靠清空它们换取连续顺取。
  assert.match(source, /requestId\.current = createUUID\(\)/)
  assert.match(source, /await api<\{ status: string \}>\(`round\/\$\{round\.id\}\/notify`, \{\}\)/)
  assert.match(source, /if \(notified && continueTaking\) window\.setTimeout\(\(\) => \{ void startTake\(\) \}, 0\)/)
})

test('留言成功弹窗有常驻 X、两个横向等宽按钮与剩余次数为 0 的收工文案', () => {
  const source = client()
  const dialog = source.slice(source.indexOf('<dialog ref={dialog}'), source.indexOf('{/* V4.2.4'))
  assert.match(dialog, /step === 'delivered' \? '留言成功！'/)
  assert.match(dialog, /className=\{styles\.modalClose\}/, 'X 必须常驻，不再按步骤条件挂载')
  assert.ok(!/step === 'result' && <button type="button" className=\{styles\.modalClose\}/.test(dialog))
  assert.match(dialog, /<button type="button" className=\{styles\.primary\} disabled=\{!!busy\} onClick=\{\(\) => void startTake\(\)\}>再顺一手<\/button>/)
  assert.match(dialog, /<button type="button" disabled=\{!!busy\} onClick=\{closeResultDisplay\}>关闭<\/button>/)
  assert.match(dialog, /今日收工，明天继续！/)
  assert.match(css(), /\.modal \.resultActions\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}/)
  assert.match(css(), /\.modal \.modalClose\{[^}]*width:44px;height:44px;min-height:44px/)
})

test('百宝箱好友选择器是同 dialog 内的独立子页，搜索走服务端权威接口', () => {
  const source = box()
  assert.match(source, /aria-labelledby="shun-item-title"/)
  assert.match(source, /selecting \? <div className=\{styles\.friendView\}>/)
  assert.match(source, /<h2 id="shun-item-title">选择好友<\/h2>/)
  assert.match(source, /placeholder="搜索好友昵称、UID或备注"/)
  assert.match(source, /\/api\/shun-master\/target-friends\?/)
  assert.doesNotMatch(source, /\/api\/friends\/list\?directory=1/)
  assert.match(source, /aria-label="清空搜索"/)
  assert.match(source, /没有找到符合条件的好友/)
  assert.match(source, /暂无可顺取的好友/)
  assert.match(source, /if \(!selectedFriend\) return\s*leaveFriendSelector\(false\)\s*onTarget\(selectedFriend\.id\)/, '确认后才进入既有道具组合与权限流程')
  assert.match(source, /savedBodyScroll\.current = bodyRef\.current\?\.scrollTop \?\? 0/, '返回时恢复百宝箱滚动位置')
  assert.doesNotMatch(source, /' · 暂不可顺取'/, '不合格好友不得作为标签填充列表')
})

test('好友列表是三段式弹性布局，只有中间两列网格滚动', () => {
  const style = css()
  assert.match(style, /\.friendView\{[^}]*display:flex;flex-direction:column;min-height:0/)
  assert.match(style, /\.friendHeader\{flex:none/)
  assert.match(style, /\.friendSearchRow\{flex:none/)
  assert.match(style, /\.friendFooter\{flex:none/)
  assert.match(style, /\.friendGrid\{[^}]*min-height:0;overflow-y:auto/)
  assert.match(style, /\.friendGrid\{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/)
  assert.match(style, /overscroll-behavior:contain/)
  assert.match(style, /\.itemBody\{min-height:0\}/)
})

test('服务端好友搜索兼容前导零 UID、昵称、备注与内部好友 ID', () => {
  const friend = {
    id: 'friend-id-1', uid: 15, nickname: '陈奕迅', displayName: 'Eason', remark: '老朋友',
  }
  for (const query of ['00015', '15', '陈奕', 'Eason', '老朋友', 'friend-id-1']) {
    assert.equal(matchesTargetFriend(friend, query), true, `${query} 应命中`)
  }
  assert.equal(matchesTargetFriend(friend, '00016'), false)
  assert.equal(matchesTargetFriend(friend, '陌生人'), false)
})

test('桌面主导航加入顺大师，位于娱乐天空与歌·颂之间且不进入移动底栏', () => {
  const features = mergeEcenterFeatureSettings()
  const keys = features.filter((item) => item.showInDesktopSidebar && item.sidebarSection === 'primary')
    .map((item) => item.featureKey)
  const shun = keys.indexOf('SHUN_MASTER')
  assert.ok(shun > keys.indexOf('ENTERTAINMENT'))
  assert.ok(shun < keys.indexOf('RATINGS'))
  assert.equal(features.find((item) => item.featureKey === 'SHUN_MASTER')?.showInQuickNavigation, true)
  assert.equal(features.find((item) => item.featureKey === 'SHUN_MASTER')?.mobile, undefined)
  assert.equal(keys.filter((key) => key === 'SHUN_MASTER').length, 1)
})
