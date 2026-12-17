# 插件索引

自 0.4.0 起本仓库只发布 **dsh-plugin-manager** 一个插件，全部本地功能已并入管理器 `src/features/`，通过 设置 → 本地插件 页内的开关启用/停用，状态存于 `<profile>/.plugin-manager/features.json`。

| 功能 id | 原插件 | 入口 |
|---|---|---|
| agent-preset-manager | dsh-agent-preset-manager | 本地插件 → Agent 预设 |
| composer-history-recall | dsh-composer-history-recall | 草稿首行 ↑/↓ |
| composer-provider-label | dsh-composer-provider-label | 输入框右侧提供方标签 |
| esc-rewind | dsh-esc-rewind | Esc / Esc Esc / /rewind / 会话头 |
| model-alpha-sort | dsh-model-alpha-sort | 设置 → 模型底部卡片 |
| notify-hub | dsh-notify-hub | 本地插件 → 通知中心 |
| session-time-bucket | dsh-session-time-bucket | 自动侧栏分组 |
| session-title-regenerate | dsh-session-title-regenerate | 本地插件 → 重新生成标题 / 会话头 / 侧栏 ⋯ / 命令 |
| sidebar-footer-stack | dsh-sidebar-footer-stack | 自动注入样式 |
| terminal-font | dsh-terminal-font | 本地插件 → 终端字体 |

MCP 服务器管理已由官方 DSH 0.3.0 的 `@deepseek-ai/dsh-mcp-manager` 与插件页「连接器」承担，本仓不再包含自研 MCP 管理。
