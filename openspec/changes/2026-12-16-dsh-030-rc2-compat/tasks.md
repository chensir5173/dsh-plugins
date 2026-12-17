# Tasks

- [x] 1. 兼容性清单：根/内层管理器与活跃子插件 `engines.dsh`，两份旧 DSH peer 改并集范围。
- [x] 2. esc-rewind：删除守卫适配 `listDescendants`（depth=1）并 fail-closed；模型工具 `output.render` 归位；补回归测试。
- [x] 3. notify-hub：根会话判定改用 `subagents.rootOf` 并保留旧回退；补回归测试。
- [x] 4. composer-provider-label：接入 `remote.models.catalog()` 并保留旧回退；补回归测试与 README。
- [x] 5. session-time-bucket：Node 24 下优先 `window.localStorage`；套件恢复 18/18。
- [x] 6. 删除 `sub-plugins/dsh-mcp-manager/`；`RETIRED_PLUGIN_DIRS` 墓碑；补墓碑自净与官方行不动用例。
- [x] 7. 根 README、管理器 README、docs/plugins.md 更新；知识库新增 `2026-12-16-dsh-030-rc2-compat.md` 并登记索引。
- [x] 8. 版本：根/内层管理器 `0.3.29 → 0.3.30`；变更子插件 esc-rewind 0.1.4、notify-hub 0.3.1、composer-provider-label 0.1.2、session-time-bucket 0.1.1。
- [x] 9. 离线验证：管理器 11 支套件、全部活跃子插件套件；沙箱仅跳过 spawn 子进程用例。
