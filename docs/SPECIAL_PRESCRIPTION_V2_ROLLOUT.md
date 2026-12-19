# 特别处方 V2 发布说明

- 增量迁移前保持 `DAILY_PRESCRIPTION_SPECIAL_V2` 未设置。该状态不改变普通 7–27 随机领取，不发额外奖励。
- 部署必须使用正式全量迁移，验证 Web 和 Worker SHA；所有旧领取写入进程退出后再启用配置。不要在生效日中途关闭开关或回到不识别版本的领取写入进程。故障需先在当前边界保护领取，未核对奖账不得通过跳过日锁继续普通发放。
- 当前业务日来自北京时间，领取与后台管理共享日期行；第一个入账成功的事务锁住日期规则。领取失败依旧允许管理员在首笔成功前修改。相同版本再次领取重用服务端预留，不同版本不能结算旧预留。
- 后台入口：娱乐天空 → 歌词处方 → 特别处方。请选择已公开的曲库条目；检测到失效条目时按后台提示处理，不改发曲库以外歌曲。没有设置特别处方的日期继续原流程。
- 不导入示例安排；上线验证依赖专用非生产合成用户、曲库与账本验证。运行 `pnpm exec tsx --test tests/special-prescription-policy.test.ts` 和 `tests/special-prescription.mysql.integration.ts`；后者只接受显式回环 `ecfc_special_prescription_qa` 库。

- 启用后，现有生产 Web 心跳每五分钟检查今天及明天的已启用自定义歌单。失效资源只发站内管理员提醒，按日期、配置版本和收件人去重；不静默改歌、不修改处方、不发挂号费。
- 回环浏览器验收另需临时 HTTPS 实例、与实例一致的专用合成 JWT 密钥和同一隔离库。设置 `SPECIAL_PRESCRIPTION_TEST_HTTPS_ORIGIN` 只到 `https://127.0.0.1:<port>`，运行 `pnpm exec tsx --test tests/special-prescription-admin-browser.integration.ts`，勿配置真实账号。
- 首次启用：合并后的提交标记 [infra-only]，待 8ab5d9fd 正式迁移及双端进程健康通过，再用受保护的 skip-db 工作流显式设置 first_special_prescription_enable=true 与 expected_live_sha。检查两条迁移已成功、北京时间当天及未来无已启用或锁定排期后才切换。不开设样例、不执行正式领取。Web 的挂号费创作者底薪参数保持不变。
- 普通回滚不跨越处方开关。确需关闭时，用单独受保护发布且先确认无当天或未来有效排期；不能证明时保留开关，先处理排期或等待跨日。

- 处方库标题改版分两段：先部署新增列与读取器（Web 显式 `DAILY_PRESCRIPTION_LYRIC_TITLE_WRITES=0`），后台可搜索和预览但不能保存新标题；原排期照常工作。核对两个域名和 Web/Worker 的版本后，再通过独立受保护的 Web 配置发布启用写入。启用后即使回滚到读取器版本，已保存的标题排期仍可正常领取；禁止回到不认识标题排期的更早版本。

- 第二段以受保护的 `skip-db` 手动发布启用 Web 的标题排期写入，同时提交 `first_special_prescription_title_writes=true` 和已验证的现网读取器 SHA。只有前后版本都声明可读且现网进程实际写入为 OFF 时才能首次启用；部署锁内先持久化读取能力下限，再切换 Web。回滚可关闭写入，但必须继续读取既有标题排期；没有读取标识的版本及无法验证标识时一律拒绝。
