# dsh-plugin-manager

面向 DSH 0.4 的本地插件管理器，版本 **0.7.1**，内置 **10** 个可开关功能；声明兼容 `engines.dsh: >=0.2.0-rc.1`，不设版本上界。**一个 bundle、一条激活行、一个 profile 依赖、无子包安装**。

0.7.1 修复内置会话时间分组的行尾布局：`[工作区名]`/`[未分组]` 位于标题后的官方行尾 resting 槽（相对时间与固定图标之前），由插件 CSS 在桌面悬停、键盘模态聚焦、菜单展开时切换显隐，以显示 dsh-ssh 分支与官方操作按钮；不重写官方或第三方行节点，退出/搜索/成员变化清理插件节点、行标记与样式。实现说明与验证边界见 [功能 README](src/features/dsh-session-time-bucket/README.md) 和 [功能验收](src/features/dsh-session-time-bucket/ACCEPTANCE.md)。

## 架构

- 宿主入口 `src/index.js`：HTTP `/__dsh-plugin-manager/*`、诊断、生命周期；`src/builtin-features.js`：功能注册表（`FEATURE_DEFS` 10 项）、每 profile 状态、旧模型迁移、`ctx.plugin()` 内部挂载/卸载、设置桥 `feature-settings`。
- 客户端 `src/client.js` 由 `tools/build-builtin-client.mjs` 从 `src/client.template.js` + `src/features/*/src/client.js` 生成（当前 10 个工厂）。只有管理器注册到 DSH client module loader；功能客户端作为内部工厂嵌入并在启用时挂到管理器的「本地插件」设置页。生成脚本兼容箭头函数工厂与 `function (require)` 工厂；请勿手改生成品。
- 功能源码与测试在 `src/features/dsh-*/`；不再有 `sub-plugins/`，不写 profile `devDependencies` 或子插件激活行。
- 内置功能清单：`agent-preset-manager`、`composer-history-recall`、`composer-provider-label`、`esc-rewind`、`model-alpha-sort`、`notify-hub`、`session-time-bucket`、`session-title-regenerate`、`sidebar-footer-stack`、`terminal-font`。

## 状态与接口

- **开关**：`<profile>/.plugin-manager/features.json`（v2，仅版本元数据与开关 `switches[id] = boolean`），重启自动挂载已启用功能。正常启停不改宿主 `cordis.patch.yml` 或 `package.json`。
- **配置**：`<profile>/.plugin-manager/config/<feature-id>.json`，功能资源在 `<profile>/.plugin-manager/config/<feature-id>/`。配置统一经配置桥读写，响应、GET 描述与变更结果使用同源脱敏视图；含原始敏感值（如明文凭据）或凭据引用的配置由宿主侧校验并拒绝/脱敏，不会原样回显给界面。配置写入的旧版本备份位于 `config-backups/<feature-id>/`。
- `GET /__dsh-plugin-manager/features` 列出功能与运行状态；`POST /__dsh-plugin-manager/set-feature-enabled {id, enabled}` 单功能实时挂载/卸载；`POST /__dsh-plugin-manager/set-features-enabled {ids, enabled}` 批量开启/关闭（状态一次持久化，按列表顺序挂载/卸载，未知 id 忽略，失败按功能隔离）。
- 内置功能面板支持逐项勾选、**全选 / 取消全选**（显示已选 n / 总数），以及按当前方向只处理可变更项的 **批量开启 (n) / 批量关闭 (n)**；批量完成后清空选择并提示刷新页面。
- `GET/POST /__dsh-plugin-manager/feature-settings` 为内置功能客户端提供原 `remote.settings.describe/update/replace` 等价的内部配置桥；支持 describe/update/replace/reset/reload/importOnce 等动作并透传修订。变更成功后返回脱敏值、来源、修订与 `changed`/`refreshRequired` 及是否已重挂；启用状态下，普通配置变化会重挂该功能。`reload` 从磁盘重读配置，差异比较只在内部使用，响应中的 `settings`、`namespaces` 等与 describe 同源脱敏，不泄露原始敏感值或凭据引用。
- 旧模型升级：首次启动读取旧 `cordis.patch.yml` 中受管功能行（含 `disabled`、`config`）导入状态，先写同批脱敏备份再删除旧功能行、旧 `devDependencies` 键与链接点；其它插件行/官方 MCP 行与依赖不动。旧混合状态按预检、备份指纹校验、原子替换、回读顺序迁移到 v2 仅开关与独立配置；重跑零写入，失败不切半成品。

## 迁移与回退

- 迁移前备份位于 `<profile>/.plugin-manager/migration-backups/<stamp>/`，仅包含脱敏的管理数据（`features.json`、`cordis.patch.yml` 受管行、`package.json` 被移除依赖键及记录 `at`/`bytes`/`sha256` 的 `manifest.json`），不是完整 profile 备份。
- 回退步骤：**停止写入**（退出 DSH，或停用/卸载管理器）；核对同批备份目录 `manifest.json` 的指纹与备份文件；确认迁移后没有用户后续改动后才可恢复。**已有后续用户改动不能被备份覆盖**；程序内事务回滚同样只恢复磁盘字节仍等于本次写入内容的路径，其余跳过并报告。
- 0.6.0 的内置功能清单已移除 `ai-quota-guard`；配置迁移只忽略旧 v2 状态中这一个已知退役开关，不挂载、不导入。旧状态文件原样保留；用户下一次成功切换开关时按当前 10 项重写，不保留退役键。其它未知开关仍以 `invalid-feature-state` 阻断迁移并保持零写入。相关旧配置与资源不会被本管理器读取或自动删除。

## 兼容范围与 DSH 0.4 适配

- **版本策略**：根包、管理器包、10 个内置功能清单及对应 `@deepseek-ai/*` peerDependencies 的 `engines.dsh` 统一为 `>=0.2.0-rc.1`。DSH 0.2.0-rc.1 以下仍被拒绝；0.4.0-rc.1 及后续版本不再仅因版本上界被排除。这里放宽的是加载门禁，不代表对未来 DSH API 变化作无条件兼容承诺；新宿主版本仍应运行回归或核对官方升级指引。
- **关联服务冒号键**：DSH 0.4.0-rc.1（Cordis 4.3）将关联服务标识改为 `remote:settings`、`remote:models`、`remote:commands`、`remote:session`。模板的 `remote.settings` 兼容代理、标题重生成、提供商标记、终端字体、通知中心、回退重来及会话时间分组的客户端读取/注入先试新冒号键，取不到再回退旧点分键；旧宿主仍可走回退路径。
- **验证边界**：冒号键与回退逻辑由管理器、10 个内置功能源码/生成 bundle 及隔离宿主测试覆盖；其中包含仅暴露冒号键的 0.4 服务桩。真实 DSH 0.4 的版本解析、配置组合与 Web 交互仍需按 [ACCEPTANCE.md](ACCEPTANCE.md) 的 A31 证据边界理解。

## 测试

```bash
node dsh-plugin-manager/tools/build-builtin-client.mjs --check
for f in dsh-plugin-manager/test/*.test.mjs; do node "$f" || exit 1; done
for f in dsh-plugin-manager/src/features/*/test/*.test.mjs; do node "$f" || exit 1; done
```

隔离运行：使用临时 `HOME`/`USERPROFILE`/`DSH_HOME`/`TMP`/`TEMP`/`TMPDIR`，绝不读写真实 `~/.dsh/profiles/web`。`builtin-features.test.mjs` 覆盖配置桥（含真实 HTTP 回环 `reload` 脱敏）、已移除的 `ai-quota-guard` 被拒绝注册与配置写入、旧 v2 状态中的已知退役开关被忽略且不挂载不改写，以及其它未知开关仍阻断迁移。这属于隔离集成验证，不是真实网络或真实 DSH 进程验收。
