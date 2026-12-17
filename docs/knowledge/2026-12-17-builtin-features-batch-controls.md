# 内置功能面板：批量开启/关闭 + 全选/取消全选（2026-12-17，0.4.2）

## 交互

- 每行功能前增加复选框；工具栏实时显示 `已选 n / 总数`。
- `全选` 勾选所有内置功能；`取消全选` 清空选择。全选或清空时禁用对应无意义按钮。
- `批量开启 (n)` 只统计**已选中且当前未启用**的功能数；`批量关闭 (n)` 只统计**已选中且当前已启用**的功能数。混合选择时两个按钮各自显示可执行数量。
- 点击批量按钮后整个面板锁定（复选框、单项开关、批量按钮全部禁用，当前方向按钮显示“批量开启中…/批量关闭中…”），请求完成后刷新列表、清空选择并提示已处理数量；若提示刷新页面，客户端界面才会同步显示/隐藏对应功能 UI。
- 纯函数 `batchTargetsOf(features, selected, enabled)` 负责按方向求可变更 id，单测直接验证。

## 宿主批量接口

- 新增 `POST /__dsh-plugin-manager/set-features-enabled`，body `{ ids: string[], enabled: boolean }`，返回与 `/features` 相同结构的快照。
- `builtin-features.js` 新增 `setFeaturesEnabled(ids, enabled)`：一次排队任务内去重并过滤未知 id（未知/空数组为 no-op），先一次性更新并保存 `.plugin-manager/features.json`，再按传入顺序逐项 `mountOne`/`unmountOne`；单个功能挂载错误只记录该功能 error，不影响其他项。

## 验证

- `node dsh-plugin-manager/tools/build-builtin-client.mjs --check` 通过（单 bundle 已重建）。
- `node dsh-plugin-manager/test/builtin-features.test.mjs`：6/6（新增批量启停：混合未知 id、状态一次持久化、挂载/卸载、未知/空输入 no-op）。
- `node dsh-plugin-manager/test/bundle.test.mjs`：6/6（模板含工具栏/全选/取消全选/批量按钮/复选框，`batchTargetsOf` 纯函数按方向过滤已变更项）。
- 管理器其余测试（entry-config/host-core/profile-anchor/root-install-shell/upstream-compat/yaml-engine）通过。
- 隔离 profile HTTP 实测：`POST /__dsh-plugin-manager/set-features-enabled` 批量关闭/开启返回正确 active 状态并持久化（见本轮运行日志）。
