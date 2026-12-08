# Android beta.40 随意门 V4 发布记录

2026-12-08，发布准备。此记录不提前声明 APK 已上线。

- Web 功能 PR #243 已合并至 820b1f98090cba70d29f9230ecfc07f8543527f1；部署 Run 47903188238 成功，公开 Health 返回该 SHA。
- 本轮生产迁移账本只读核对：222 条成功、0 条待执行、0 条活动失败；V4 无 Prisma 模型、迁移、Worker 或同步规则变更。
- 真实生产已部署 helper 只读采样：1/3 条动态均 3 次 SQL，评论预览数量为 [3] / [3,3,1]，无非作者删除权限。该服务采样不冒充 HTTP 登录验收。
- 版本目标 beta.40/code53；现行 beta.39/code52 APK 和完整 Version API 配置已保存为回滚基线。forceUpdate=false、minimumVersionCode=19 保持。
- 本 PR 仅扩展现有固定制品校验、正式签名校验、code52 回滚源验证及 Version API CAS。保留历史 beta39 固定制品文件，禁止覆盖旧发布对象。
- 负责人明确接受 AAC 初始化剩余风险；真实视频缓存完整性、ARM64 及实际体验仍待本人验收，不能表述为问题已修复或测试已通过。
- 严重播放回归、权限/数据异常或新增原生崩溃时停止推荐新包并按既有机制恢复安全分发；Android 已升级用户需更高 code 的修复包，不能依赖低版本覆盖安装。
- 最终 APK 的已合并 Mobile SHA、构建 Run、摘要及大小必须由实际构建结果写入 android-internal-beta.json 后，才能通过正式上传和版本 CAS。

## code53 → code52 应急停止推荐

- 现有 restoreAndroidVersionEnv 原子恢复函数已增加且仅增加 targetVersionCode=52，CLI 为 ANDROID_RELEASE_OPERATION=rollback-code52。仍要求生产 SHA、部署锁、mode 600 同属主备份、code53 完整元数据及对象 key CAS、beta40 与 beta39 固定制品。
- 备份名必须使用本次 Configure workflow 实际记录的 ENV_BACKUP_CREATED；输入仅含公开版本元数据、固定制品和备份名，不含数据库或签名凭据。
- 仅恢复九项 Android 元数据；保留当前所有非 Android 配置。应用既有 Web reload 和公开 Health/Version/旧 APK 全量回读验证。紧急执行仍须持有同一生产部署锁，遇到 SHA 或 CAS 变化先停止，不覆盖并行发布。
- 隔离文件系统回归实际验证成功恢复、错误 CAS/对象/摘要/越界备份路径拒绝且文件不变、保留其他配置、重复恢复拒绝。本轮未执行生产回退。
- 该操作停止向未升级用户推荐 code53；已升级用户仍需更高 code 修复，不代表可以原地降级。

## 最终构建及签名证据

- Mobile PR #47 已合并：6bf5b6da745352d5903a6e35a24137466df63b18；合并后 CI Run 47907289576 成功，933 PASS、31 既有/条件 SKIP、0 FAIL。
- Ubuntu 最终构建 Run 47907367388 成功，私有 Artifact 16103610342；SOURCE_SHA 与真实合并提交一致。
- 正式 APK：185604860 bytes；SHA-256 C0F6F4FD0ABBD8571364161D5CE8D4123319E5D32962320F0758F5EB2FC3D4D8。
- 正式证书 SHA-256：12954323F60A594D2AB69DCB93112E8EB0A63344B11C03DAB5FCCA51A3FCD52B，zipalign/v2 签名、四 ABI 及内嵌 JS bundle 均已校验。
- 上传及公开 Version API 切换尚未执行，本记录不将签名成功等同于发布成功。
