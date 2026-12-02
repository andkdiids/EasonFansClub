# 随意门 Android API 兼容接入

2026-12-02，候选变更，尚未部署。

原生端复用 SocialPost、SocialPostMedia、SocialPostLike、SocialPostComment 及现有同步服务。此 PR 相对最新 main **无 Prisma Schema / migration / Worker 变更**。

## 兼容扩展

- 信息流、详情、评论及点赞/删除接受既有 Mobile Bearer；Cookie 保留。中间件仅精确放行相关路径和方法，由 handler 验证真实 JWT、权限和开放状态。
- 读取响应 `private, no-store`，按 Cookie/Authorization 区分；不缓存用户点赞状态。
- 点赞可选 `{liked:boolean}` 为幂等目标状态。旧 Web 空请求保留切换。显式状态事务 READ COMMITTED，避免并发 skipDuplicates 后旧快照计数；不改变旧 Web 事务规则。
- 发表评论可选 `Idempotency-Key`（8–128 位字母数字、下划线、短横线）。用户/帖子/key 摘要生成现有评论主键；同 payload 重放返回原 201，不重复通知；冲突及已删除评论 409；无 key 的 Web 行为不变。
- 详情可选 `focus=<commentId>`，返回对应现存根评论和目标回复；无 focus 响应保持原契约。不会暴露已删评论。
- 评论按 createdAt/id ASC，根评论与回复独立游标；客户端显式传 `limit=20`。保留 300 graphemes、内容审核、一级回复、作者/后台删除权限、限流和 Origin 检查。
- 只复用已有 REPLY 通知及 `/anywhere-door/:id#comment-:id`；不新增点赞或系统推送类型。

## 验证

独立 MySQL 8.4.11 + 实际 HTTP：18 项通过，含并发点赞/评论、响应丢失后重试、Cookie/Bearer/过期/越权、回复通知去重、游标及删除。脚本 `tests/anywhere-door-native.mysql.integration.ts` 严格限定本地专用 URL，凭据必须由受保护配置文件提供；不属于普通 unit 自动发现，不能误连生产。

最新 main 基线 TypeScript 通过；相关测试 38 项通过。默认 Web 契约与 Instagram Worker 未变。配套 Mobile PR 的功能矩阵、API 及 Android 证据见其 `docs/ANYWHERE_DOOR_NATIVE.md`。

## 顺序及回滚

本轮只提交草稿 PR，不部署。后续获准发布时先部署此向后兼容 API，再发布 App。若服务器未升级，App 显示已有鉴权/网络错误，绝不直接访问 Instagram。回滚旧服务器将使原生入口不可用，应同步停止推荐新客户端，不能把返回网页作为原生能力。
