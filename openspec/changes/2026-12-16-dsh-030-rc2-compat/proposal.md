## Why

DSH 0.3.0-rc.2 改变了本仓插件依赖的若干契约：核心优先读取插件 `engines.dsh`（旧 `peerDependencies: ^0.2.0-rc.1` 会被判不兼容）；`SubagentRuntime.listChildren` 与 `AgentRegistry.roots()` 被移除；`remote.session.modelCatalog()` 移至 `remote.models.catalog()`；`defineTool` 的用户渲染器只从 `options.output.render` 读取。同时官方核心已内置 `@deepseek-ai/dsh-mcp-manager` 与插件页「连接器」，本仓继续携带自研 MCP 管理已无必要且与官方重叠。

## What Changes

- 所有活跃插件与根/内层管理器清单声明 `engines.dsh: "^0.2.0-rc.1 || ^0.3.0-rc.2"`，esc-rewind / composer-provider-label 的 DSH peer 范围同步更新。
- `dsh-esc-rewind` 删除守卫改用 `subagents.listDescendants`（仅深度 1 直接子代理；调用失败/服务存在但无列举方法一律 fail-closed），保留 `listChildren` 旧核心回退；两个模型工具的 `render` 移入 `output`。
- `dsh-notify-hub` 根会话判定优先用 `subagents.rootOf(agent)`，旧 `agents.roots()` 仅作回退。
- `dsh-composer-provider-label` 模型目录优先用 `remote.models.catalog()`，旧 `remote.session.modelCatalog()` 仅作回退。
- `dsh-session-time-bucket` 存储解析优先取 `window.localStorage`，避免 Node 24 全局 `localStorage` 遮蔽测试桩。
- 删除 `sub-plugins/dsh-mcp-manager/` 整目录；`RETIRED_PLUGIN_DIRS` 保留墓碑 `dsh-mcp-manager`，启动自净仅清理旧 `mcp-manager` 行、`dsh-mcp-manager` 依赖键与断链/链接点，不触碰官方 `mcp-*` / `mcp-server-*` 行或真实目录。
- 管理器自建的一级 `settings.section` 与私有子槽 `settings.localPlugins.tab` 保持不变（不依赖官方旧插件页槽）。
- 新增 `dsh-plugin-manager/test/upstream-compat.test.mjs` 及 esc-rewind / notify-hub / provider-label / retired-sweep 回归用例；文档与知识库同步更新。

## Non-goals

- 不迁移或改写用户的官方 MCP 配置；不删除 `$DSH_HOME/.dsh-mcp-manager/` 旧状态。
- 不自动归档本变更，不改写 canonical specs；不改动真实运行中的 profile。
