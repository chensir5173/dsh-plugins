## ADDED Requirements

### Requirement: DSH 0.3.0-rc.2 兼容声明与已移除能力清理

管理器与每个活跃子插件的清单 SHALL 以 `engines.dsh` 声明 `^0.2.0-rc.1 || ^0.3.0-rc.2`，任何 `@deepseek-ai/dsh*` peer 范围 MUST NOT 把 0.3.0-rc.2 排除在外。

`dsh-mcp-manager` SHALL NOT 再作为本仓子插件提供；管理器 MUST 在 `RETIRED_PLUGIN_DIRS` 保留其墓碑，使启动自净仍清理旧 profile 的 `mcp-manager` 激活行、`dsh-mcp-manager` 依赖键和断链/链接点。自净 MUST NOT 修改任何官方 `mcp-*` / `mcp-server-*` 行、`@deepseek-ai/dsh-mcp-manager` 依赖键或真实目录。

#### Scenario: 旧 profile 仍有自研 MCP 插件残留
- **WHEN** 临时 profile 的 patch 同时含 `mcp-manager` 与官方 `mcp-server-CodeMap` 行，package.json 同时含 `dsh-mcp-manager` 与 `@deepseek-ai/dsh-mcp-manager` 键，且存在断链 junction 与恰好同名的真实目录
- **THEN** 自净只移除 `mcp-manager` 行、`dsh-mcp-manager` 键与断链链接点；官方行、官方依赖键与真实目录保持原样，第二次自净零改动。
