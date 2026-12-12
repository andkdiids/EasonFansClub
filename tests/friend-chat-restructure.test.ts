import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compareFriendConversationOrder } from '../lib/friend-conversation-order'

const read = (path: string) => readFileSync(path, 'utf8')
const dock = read('components/FriendDock.tsx')
const conversations = read('app/api/direct-conversations/route.ts')
const messages = read('app/api/direct-conversations/[conversationId]/messages/route.ts')
const clear = read('app/api/direct-conversations/[conversationId]/clear/route.ts')
const schema = read('prisma/schema.prisma')

test('好友弹窗一级导航四项平级，通讯录内保留 A-Z 与分组', () => {
  assert.match(dock, /type FriendDockTab = 'chat' \| 'contacts'/)
  assert.match(dock, /useState<FriendDockTab>\('chat'\)/)
  assert.match(dock, /defaultView: GrowthDockView \| null = 'today'/)
  assert.match(dock, /setGrowthView\(defaultView\)/)
  assert.match(dock, /setActiveTab\(tab\)/)
  const pager = read('components/FriendSwipePager.tsx')
  assert.match(dock, /<FriendSwipePager[\s\S]*?panes=\{\[\s*\{ id: 'chat',[\s\S]*?\{ id: 'contacts', label: '通讯录',[\s\S]*?\{ id: 'today', label: '今天只做一件事',[\s\S]*?\{ id: 'new-life', label: '新生活',/)
  assert.match(dock, /id: 'chat', describedBy: directUnreadCount \? 'friend-dock-chat-unread-description' : undefined, label: <span className="friend-dock-chat-tab-label">好友\{directUnreadCount \? [\s\S]*?data-friend-unread-dot aria-hidden="true"[\s\S]*?id="friend-dock-chat-unread-description" hidden[\s\S]*? : null\}<\/span>/)
  assert.match(pager, /panes\.map\(\(p,i\)=>\s*<button[\s\S]*?aria-describedby=\{p\.describedBy\} role="tab"[^>]*aria-selected=\{i===active\}[\s\S]*?onClick=\{\(\)=>select\(i\)\}>\{p\.label\}<\/button>/)
  assert.match(dock, /type FriendDockPrimaryTab = FriendDockTab \| GrowthDockView/)
  assert.match(dock, /PRIMARY_DOCK_TABS: readonly FriendDockPrimaryTab\[\] = \['chat', 'contacts', 'today', 'new-life'\]/)
  assert.match(dock, /onSelect=\{\(index\) => \{ const tab = PRIMARY_DOCK_TABS\[index\]; if \(tab\) selectPrimaryTab\(tab\) \}\}/)
  assert.match(dock, /if \(tab === 'today' \|\| tab === 'new-life'\) \{\s*openGrowthView\(tab\)\s*return\s*\}/)
  assert.doesNotMatch(dock, /friend-dock-growth-links/)
  assert.match(dock, /id: 'chat',[^\n]+\s*ready:[^\n]+content: \(\) => \(\s*<div className="friend-list-layout friend-chat-list-layout">/)
  assert.match(dock, /activeTab === 'contacts'/)
  assert.match(dock, /friendListViewMode === 'alphabetical'/)
  assert.match(dock, /friendListViewMode === 'groups'/)
  assert.match(dock, /FriendAlphabetIndex/)
})

test('聊天接口只返回有可见私信的会话，不把空会话当聊天', () => {
  assert.match(conversations, /DirectMessage: \{[\s\S]*take: 1/)
  assert.match(conversations, /ConversationParticipant: \{ some: \{ userId: \{ not: user\.id \}, isDeleted: false \} \}/)
  assert.match(conversations, /if \(!mine \|\| !latest \|\| !directMessageVisibleAfterClear\(latest, mine\)\) return \[\]/)
  assert.match(conversations, /sort\(compareActionableConversationOrder\)[\s\S]*ranked\.slice\(offset, offset \+ pageSize\)/)
  assert.match(conversations, /const visibleIds = page\.map[\s\S]*where: \{ id: \{ in: visibleIds \}/)
})

test('聊天项使用最后消息、真实时间倒序、备注和未读数，并避免逐聊天 N+1', () => {
  const rows = [
    { latestMessageAt: new Date('2026-08-28T03:00:00.000Z'), fallbackAt: new Date('2026-01-01T00:00:00.000Z'), stableId: 'a' },
    { latestMessageAt: new Date('2026-08-28T03:10:00.000Z'), fallbackAt: new Date('2026-01-01T00:00:00.000Z'), stableId: 'b' },
  ]
  assert.deepEqual(rows.sort(compareFriendConversationOrder).map((row) => row.stableId), ['b', 'a'])
  assert.match(conversations, /loadFriendRemarkMap\(user\.id, otherUserIds\)/)
  assert.match(conversations, /getEquippedBadgesForUsers\(otherUserIds\)/)
  assert.match(conversations, /unreadCount: unreadByConversation\.get\(row\.id\) \|\| 0/)
  assert.match(dock, /latestMessage\?\.preview/)
  assert.match(dock, /onOpen=\{\(\) => void openChat\(conversation\.otherUser, conversation\.id\)\}/)
})

test('聊天删除是当前参与者 clearedAt，不物理删除消息，新消息可以恢复', () => {
  assert.match(dock, /600\)/)
  assert.match(dock, /longPressTriggeredRef/)
  assert.match(dock, /title="删除聊天"/)
  assert.match(dock, /<ConfirmDialog[\s\S]*title="删除聊天？"/)
  assert.match(dock, /fetch\(`\/api\/direct-conversations\/\$\{target\.id\}\/clear`[\s\S]*method: 'POST'/)
  assert.match(dock, /setConversations\(\(current\) => current\.filter\(\(conversation\) => conversation\.id !== target\.id\)\)/)
  const receipts = readFileSync('lib/direct-conversation-read.ts', 'utf8')
  assert.match(clear, /clearDirectConversation\(user\.id, conversationId\)/)
  assert.match(receipts, /clearedAt, clearedSequence: sequence/)
  assert.doesNotMatch(clear + receipts, /directMessage\.(delete|deleteMany)/)
  assert.match(messages, /directVisibleAfterClear\(viewerParticipant\)/)
  assert.match(schema, /model ConversationParticipant[\s\S]*clearedAt\s+DateTime\?/) 
})

test('聊天错误显示重试而非误报暂无聊天，通讯录与聊天数据状态分离', () => {
  assert.match(dock, /chatListError/)
  assert.match(dock, /聊天列表加载失败/)
  assert.match(dock, /onClick=\{\(\) => void loadConversations\(\)\}/)
  assert.match(dock, /conversationsLoaded && !conversations\.length/)
  assert.match(dock, /activeTab !== 'contacts'/)
  assert.match(dock, /activeTab !== 'chat'/)
})
