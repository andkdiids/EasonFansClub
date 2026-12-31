import type { AdminNavigationGroup } from '@/components/AdminHomeSurface'
import { adminModulePermissions, type AdminPermissionKey } from '@/lib/admin-permission-config'
import { reviewSourceDefinitions } from '@/lib/review-center'

/** Menu visibility only. The destination pages and APIs retain their own existing permission checks. */
export function adminNavigationPermissionKeys(href: string): readonly AdminPermissionKey[] {
  const route = href.split(/[?#]/, 1)[0]
  if (route === '/admin/review/videos') return ['post_manage', 'site_config_manage']
  if (route === '/admin/review') return [...new Set<AdminPermissionKey>([...reviewSourceDefinitions.map(item => item.permission), 'avatar_frame_manage'])]
  const exact = adminModulePermissions[route]
  if (exact) return [exact]
  const parent = Object.keys(adminModulePermissions)
    .filter(candidate => route.startsWith(candidate + '/'))
    .sort((a, b) => b.length - a.length)[0]
  return parent ? [adminModulePermissions[parent]] : []
}

export function visibleAdminNavigation(permissionSet: ReadonlySet<AdminPermissionKey>, superAdmin: boolean, voiceEnabled: boolean) {
  return adminNavigationGroups.map(group => ({
    ...group,
    items: group.items.filter(item => {
      if (item.href.startsWith('/admin/voice-comments') && !voiceEnabled) return false
      return superAdmin || adminNavigationPermissionKeys(item.href).some(key => permissionSet.has(key))
    }),
  })).filter(group => group.items.length > 0)
}

export const adminNavigationGroups: readonly AdminNavigationGroup[] = [
  {
    title: "审核管理",
    desc: "审核与违规处置，集中处理用户提交内容。",
    area: "operations",
    items: [
      { href: '/admin/review/videos', title: '视频管理', desc: '查看视频处理记录与发布设置。' },
      { href: '/admin/review', title: '审核中心', desc: '统一审核帖子、沙龙、创作平台、表情包、演唱会投稿和今日内容。' },
      { href: '/admin/voice-comments/reports', title: '語音舉報審核', desc: '獨立語音舉報工單與受限證據人工審核。' },
      { href: '/admin/voice-comments', title: '語音評論管理', desc: '語音小黑屋、成長權限配置及真實語音統計。' },
      { href: '/admin/avatar-frames', title: '头像框管理', desc: '上传透明 PNG 头像框、设置定位与有效期、发放并查看记录。' },
      { href: '/admin/banned-words', title: '违禁词管理', desc: '新增、删除、启停违禁词，并重新扫描全站历史内容。' },
      { href: '/admin/cantonese', title: '粤语课程审核', desc: '预览候选课程包，审核粤语教学内容、题目和标准音频。' },
      { href: '/admin/clinic', title: '阿士匹灵门诊部', desc: '处理匿名病历、会诊和举报；后台可核对真实用户身份。' },
      { href: '/admin/salon', title: '沙龙管理', desc: '维护作品分类、场次和图片；审核入口进入统一审核中心。' },
      { href: '/admin/stickers', title: '表情包资料管理', desc: '维护官方表情、排序和排行；用户合集审核进入统一审核中心。' },
    ],
  },
  {
    title: "社区内容运营",
    desc: "维护广场周边内容、今日、留言与公告。",
    area: "operations",
    items: [
      { href: '/admin/today', title: '今日内容管理', desc: '管理历史上的今天内容；审核入口进入统一审核中心。' },
      { href: '/admin/anywhere-door', title: '随意门管理', desc: '查看 Provider 状态、登记 Worker 同步请求并管理已同步动态。' },
      { href: '/admin/registration-messages', title: '挂号页留言管理', desc: '管理挂号页留言、公告和活动提醒。' },
      { href: '/admin/notifications', title: '公告管理', desc: '发布与管理后台系统公告。' },
      { href: '/admin/birthday-messages', title: '生日祝福文案', desc: '维护生日纪念通知文案池。' },
    ],
  },
  {
    title: "活动与物料",
    desc: "管理活动、演唱会、兑换与开奖记录。",
    area: "operations",
    items: [
      { href: '/admin/activities', title: '活动中心管理', desc: '创建、编辑、发布、取消和维护活动。' },
      { href: '/admin/concerts', title: '演唱会管理', desc: '管理演唱会专题、场次、时间线、教程和登记入口。' },
      { href: '/admin/material-redemptions', title: '还有什么可以送给你', desc: '创建物料、设置资格条件、处理库存、订单、核销与退款。' },
      { href: '/admin/redemption-codes', title: '兑换码管理', desc: '创建兑换码活动、批量生成、导出 Excel 并查看兑换记录。' },
      { href: '/admin/activities/lottery-records', title: '话题活动开奖记录', desc: '只读查看开奖批次、中奖记录与收货信息提交状态。' },
      { href: '/admin/content', title: '活动内容管理', desc: '保留原内容中心入口，管理活动与其他内容入口。' },
    ],
  },
  {
    title: "创作与市场",
    desc: "管理创作工具、商品及收益。",
    area: "operations",
    items: [
      { href: '/admin/studio', title: '贝多芬与我管理', desc: '查看工具注册状态、项目数量和待审核公开作品。' },
      { href: '/admin/avatar-frame-market', title: '跳蚤市场与创作收益', desc: '头像框投稿审核、商品、兑换、收益、结算与运营配置。' },
    ],
  },
  {
    title: "EasMusic 与文化馆",
    desc: "音乐、曲库、评分和文化档案。",
    area: "operations",
    items: [
      { href: '/admin/music', title: 'EasMusic 管理', desc: '进入 EasMusic 管理总览及其子模块。' },
      { href: '/admin/music/songs', title: '曲库管理', desc: '从 EasMusic 歌曲库维护游戏可用曲目。' },
      { href: '/admin/ratings', title: '歌·颂管理', desc: '查看评分统计，处理违规短评；歌曲和专辑仍由曲库管理。' },
      { href: '/admin/culture', title: 'Eason 文化馆管理', desc: '管理歌曲百科、专辑馆、电影馆、Live 档案和每日一句。' },
    ],
  },
  {
    title: "娱乐与游戏",
    desc: "各游戏配置、每日处方与排行榜。",
    area: "operations",
    items: [
      { href: '/admin/entertainment/lyrics', title: '歌词处方库', desc: '维护娱乐天空每日抽奖使用的歌词处方。' },
      { href: '/admin/shun-master', title: '顺大师', desc: '管理顺大师配置、挂号费结算与平台补偿。' },
      { href: '/admin/entertainment/guess-song', title: '听听题库', desc: '维护听听题目、答案与私有音频变体。' },
      { href: '/admin/entertainment/guess-song/leaderboard', title: '听听排行榜', desc: '管理听听周榜、月榜、年榜和成绩补分。' },
      { href: '/admin/entertainment/guess-song/duel', title: '听听·对决管理', desc: '查看实时 1v1 对决、结算、断线与风控审计。' },
      { href: '/admin/entertainment/guess-song#game-config', title: '游戏相关配置', desc: '沿用听听管理页中的游戏配置入口。' },
      { href: '/admin/entertainment/want-listen', title: '想听', desc: '管理想听开关、三种模式、假歌名库与基础数据概览。' },
      { href: '/admin/entertainment/want-listen/leaderboard', title: '想听排行榜', desc: '管理想听、粤语残片、防不胜防排行榜成绩。' },
      { href: '/admin/entertainment/undercover-star', title: '卧底巨星', desc: '管理房间制多人游戏开关、词组难度、分类与使用统计。' },
    ],
  },
  {
    title: "勋章与成长",
    desc: "成就、勋章、天使的礼物及成长体系。",
    area: "operations",
    items: [
      { href: '/admin/achievements', title: '成就 / 勋章管理', desc: '管理成就、勋章、稀有度、条件和手动发放。' },
      { href: '/admin/badges', title: 'E院勋章管理', desc: '维护 PNG 勋章、图鉴可见性、昵称闪光、佩戴和发放记录。' },
      { href: '/admin/angel-gift', title: '天使的礼物', desc: '管理可配置主题、奖池、余药回收规则与执药统计。' },
      { href: '/admin/growth', title: '成长系统管理', desc: '维护等级名称、升级经验和任务奖励。' },
    ],
  },
  {
    title: "视觉与导航",
    desc: "页面外观、媒体、主题装扮和导航顺序。",
    area: "operations",
    items: [
      { href: '/admin/home', title: '首页内容', desc: '管理首页 Hero、文案、排序和启用状态。' },
      { href: '/admin/home', title: '首页 Hero 管理', desc: '管理首页 Hero 图片、文案和排序。' },
      { href: '/admin/decoration', title: '主题装扮管理', desc: '管理节日装饰与动态效果，预览可用位置。' },
      { href: '/admin/appearance', title: '网站整体外观', desc: '修改前台文案、颜色、图片和导航图标。' },
      { href: '/admin/visuals', title: '页面视觉总览', desc: '进入登录、注册、欢迎页和首页视觉设置。' },
      { href: '/admin/visuals/login', title: '登录页视觉', desc: '设置登录页背景与响应式构图。' },
      { href: '/admin/visuals/register', title: '注册页视觉', desc: '设置注册页背景与响应式构图。' },
      { href: '/admin/visuals/welcome', title: '欢迎页视觉', desc: '设置欢迎页背景与响应式构图。' },
      { href: '/admin/visuals/home', title: '首页视觉', desc: '设置首页视觉媒体与构图。' },
      { href: '/admin/visuals/activities', title: '活动中心背景', desc: '设置活动中心背景媒体与响应式构图。' },
      { href: '/admin/default-avatars', title: '默认头像管理', desc: '维护系统默认头像池。' },
      { href: '/admin/live-photo', title: '实况照片管理', desc: '配置实况照片规格、转码并发与存储，查看媒体处理状态。' },
      { href: '/admin/ecenter-features', title: 'E院中心功能排序', desc: '调整 E院中心弹窗、移动端中心菜单和侧栏快捷入口的共同顺序与启用状态。' },
    ],
  },
  {
    title: "数据与反馈",
    desc: "运营统计、生日信息、反馈与更新。",
    area: "operations",
    items: [
      { href: '/admin/dashboard', title: '打开数据面板', desc: '查看注册、发帖、回复、挂号等核心数据。' },
      { href: '/admin/birthdays', title: '生日管理', desc: '查看今日生日用户并保护隐私信息。' },
      { href: '/admin/feedback', title: '用户反馈管理', desc: '查看、回复和关闭用户反馈。' },
      { href: '/admin/changelog', title: '更新日志管理', desc: '发布网站更新记录与功能说明。' },
    ],
  },
  {
    title: "账户与挂号",
    desc: "账号管理、用户操作记录及历史补签。",
    area: "management",
    items: [
      { href: '/admin/users', title: '用户管理', desc: '管理用户状态、权限、昵称冷却和重复账号。' },
      { href: '/admin/user-operations', title: '用户操作记录', desc: '查看今日重要操作、高风险用户，以及单个用户的统一审计时间线。' },
      { href: '/admin/checkin-makeup', title: '手动补签', desc: '免费为用户补历史挂号，并记录管理员审计原因。' },
    ],
  },
  {
    title: "资产与奖励",
    desc: "贡献奖励及全站挂号费发放。",
    area: "management",
    items: [
      { href: '/admin/user-rewards', title: '用户奖励', desc: '用户投稿、建议或内容被采纳后，记录并发放贡献奖励。' },
      { href: '/admin/global-points-grants', title: '全站挂号费发放', desc: '向全站有效用户批量发放挂号费，并保留批次结果与审计记录。' },
    ],
  },
  {
    title: "安全与入院",
    desc: "体检、注册、验证安全与内测。",
    area: "management",
    items: [
      { href: '/admin/ehospital', title: 'E院体检设置', desc: '配置听力验证的开关、题量、通过分数和每日次数。' },
      { href: '/admin/security-settings#registration-settings', title: '注册流程设置', desc: '设置注册方式与注册开关。' },
      { href: '/admin/security-settings#verification-settings', title: '验证设置', desc: '设置邮箱、手机和密保验证策略。' },
      { href: '/admin/security-settings#security-settings', title: '账户安全设置', desc: '配置密码找回和账户安全策略。' },
      { href: '/admin/beta-access', title: '内测管理', desc: '开启或关闭 Android 内测准入，生成一次性显示的邀请码并撤销设备资格。' },
    ],
  },
  {
    title: "管理员与审计",
    desc: "现有管理员、权限设置及管理审计。",
    area: "management",
    items: [
      { href: '/admin/admins', title: '管理员管理', desc: '添加管理员、移除管理员并编辑后台权限。' },
      { href: '/admin/admin-actions', title: '管理员操作记录', desc: '按管理员、操作类型、对象和时间追溯内容管理操作。' },
    ],
  },
] as const
