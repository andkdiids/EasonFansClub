# 随意门 V4 批量评论契约

基线 main b109255e；配套 Mobile PR andkdiids/eason-fans-club-app#47。

GET /api/anywhere-door?commentsPreview=1 在每条现有动态增加 commentsPreview（最多三条根评论）与 commentsPreviewNextCursor。仅已通过现有登录、功能访问权限及限流检查的请求可取得预览。未携带此参数的 Cookie/Bearer 客户端保持原始响应。响应仍为 private,no-store 并 Vary Cookie,Authorization。

根评论沿用 createdAt/id 升序、parentId=null、deletedAt=null；服务端对整个有界 feed 一次批量关系读取，每帖取四条以判断后三条的续页。空 feed 不查询。replies 初始为空，replyCount 沿用现有 Web 计数规则，canDelete 仅当前作者为 true。继续使用现有 GET /api/anywhere-door/:postId/comments?limit=20&cursor=... 加载根评论，parentId=... 加载一级回复。既有写入、幂等、通知和权限不变。

无需新模型、迁移、Worker 或依赖。新增服务保持数据库注入仅用于单元及真实查询计数验证。

本地验证：新增预览单元测试3项通过（连同现有提交幂等单元共4项）；真实隔离MySQL/HTTP 7项通过，单帖和三帖均3次SQL。覆盖0/2/5根评论、软删除、排序、回复计数、Cookie旧响应、Bearer预览、续页无重复、401及当前用户删除权限。测试仅允许 ecfc_anywhere_native_qa 本地库和本地HTTP，创建随机命名数据并清理自己的行，不重建数据库。

运行：ANYWHERE_DOOR_QA_SECRET_FILE 指向受保护隔离配置（字段 databaseUrl/baseUrl/jwtSecret/mobileSecret），pnpm exec tsx tests/anywhere-door-feed-preview.mysql.integration.ts。配置及日志不得提交凭据。

本轮仅开发、测试和草稿PR；不合并、不部署、不发布APK、不修改Version API。Android真实媒体联调与后续最终CI结果另行补充，不以合成夹具冒充生产验收。
