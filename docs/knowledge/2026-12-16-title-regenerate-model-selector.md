# 标题重生成：默认 Provider / Model / Effort 选择（2026-12-16）

- `dsh-plugin-manager` 0.4.1 / `dsh-session-title-regenerate` 0.2.0。

## 行为

- 设置页（设置 → 本地插件 → 重新生成标题）读取 `remote.models.catalog()`：provider 下拉来自 `value.groups`，模型下拉来自所选 group 的 `models`，Effort 下拉含 `off` + 该模型 `reasoning.efforts` ids（支持 `xhigh/minimal` 等目录动态档位）。
- 默认保存结构：`{ provider, model, thinking, reasoningEffort, maxOutputTokens }`，经管理器内置功能的 `feature-settings` 桥写入 `<profile>/.plugin-manager/features.json` 并重挂 title-regenerate，下一轮 `/regenerate-title` 直接调用该 provider/model/effort。
- provider/model 留空字符串 = 跟随当前会话 requestHeader；UI 选择模型时自动取 `reasoning.defaultEffort`（若合法）否则 `off`；手工切换 Effort 非 off 时自动 `thinking:true`。
- 宿主 `normalizeReasoningEffort` 从静态表改为接受 `/^[a-z][a-z0-9_-]{0,31}$/`（旧大写 HIGH/数字仍回落 off）；`normalizeEntryConfig` 对 provider/model trim，空串归一为 undefined；`makeHandler` 已有优先配置路由逻辑。
- 模型目录缺席/失败时 Show fallback hint + 内置 `off/low/medium/high/max`，不阻塞设置保存；`readRemoteModels` 通过 `ctx.get("remote.models")` / `ctx.inject(["remote.models"])` / 注入作用域查找，不裸读 throwing getter。
- 客户端仍是嵌入式源码：修改 `dsh-plugin-manager/src/features/dsh-session-title-regenerate/src/client.js` 后必须运行 `node dsh-plugin-manager/tools/build-builtin-client.mjs` 生成 `dsh-plugin-manager/src/client.js`。

## 验证

- `node dsh-plugin-manager/src/features/dsh-session-title-regenerate/test/bundle.test.mjs`：33/33 通过，新增：宿主用配置 provider/model/effort（`ark/doubao-pro/xhigh`）调用 llm.stream；空 provider/model 回落会话路由；动态 effort 归一化；providerGroupsOf/effortIdsFor/defaultEffortFor/readModelCatalog/sameSettings/effectiveSummary/saveSettings 测试；渲染 provider/model/effort 三个 select。
- `node dsh-plugin-manager/tools/build-builtin-client.mjs --check` 通过；`bundle/root-install-shell/upstream-compat/builtin-features` 管理器测试通过。
- 隔离实例手工/HTTP 验证：`GET/POST /__dsh-plugin-manager/feature-settings?id=session-title-regenerate` 200 返回 namespaces；重启后 title-regenerate 挂载 active。
- 已知：隔离无头 Chrome 在预览版说明弹窗处不稳定，未能自动点击进设置页完成端到端下拉截图；这是测试自动化限制，不改变单测/构建/接口验证结论。
