# dsh-plugins

面向 DSH 0.4 的本地插件管理器（版本 0.7.1；兼容声明 `engines.dsh: >=0.2.0-rc.1`，不设版本上界）。现在**只安装一个插件 `dsh-plugin-manager`**：10 个功能全部内置在管理器源码里（`dsh-plugin-manager/src/features/`），由管理器自己的「本地插件」设置页开关。**一个 bundle、一条激活行、无子包安装**。

## 安装

```bash
dsh plugin --profile web add git+https://github.com/Chen5173/dsh-plugins.git
# 本地开发：dsh plugin --profile web add <仓库根>
```

重启 `dsh web` → 设置 → 本地插件。首次启动若检测到旧版模型（profile 中有旧子插件激活行 / `devDependencies` 键），会先写出同批脱敏备份，再把旧管理行/依赖键迁移为 `.plugin-manager/features.json` 功能开关并清理；官方 MCP 等其它插件的行与依赖保持原样。若迁移前备份或写入失败会拒绝切换，不会把失败报成成功。

## 内置功能（均可独立开关）

- `agent-preset-manager` Agent 预设
- `composer-history-recall` 历史召回
- `composer-provider-label` 提供商标记
- `esc-rewind` 回退重来
- `model-alpha-sort` 模型排序
- `notify-hub` 通知中心
- `session-time-bucket` 会话时间分组
- `session-title-regenerate` 标题重生成
- `sidebar-footer-stack` 侧栏底栏竖排
- `terminal-font` 终端字体

内置功能面板支持逐项开关，也支持勾选 + 全选/取消全选后批量开启/关闭（批量按钮上的数字是该方向真正会变更的项数）。

## 统一配置位置

- **开关**只写入当前 profile 的 `/.plugin-manager/features.json`（v2 仅含版本元数据与 `switches` 开关），不再修改 profile `cordis.patch.yml` 或 `package.json`。
- **各功能的普通配置与功能资源**位于 `/.plugin-manager/config/<feature-id>.json` 与 `/.plugin-manager/config/<feature-id>/`，统一经管理器的 `feature-settings` 配置桥读取、按修订写入、重载与重置；敏感字段在返回和备份中以脱敏值表示，原文只保留在宿主凭据服务中。各功能的具体配置以对应源码与 schema 为准。
- 0.6.0 起内置额度守护已移除，旧 profile 中可能保留的 `.plugin-manager/config/ai-quota-guard*` 数据不会被本管理器读取或删除；如需额度守护，请单独安装对应插件。


## 迁移与回退

- 升级到 0.5.0+ 首次启动时，旧混合状态会迁移为 `features.json` v2 仅开关 + 独立配置文件；迁移前在 `/.plugin-manager/migration-backups/<stamp>/` 写出同批**脱敏**备份（`manifest.json` 记录 `at`、各文件 `bytes` 与 `sha256`，备份只含受管行/依赖键等的脱敏内容，不是完整 profile 备份）。旧版通知配置中由宿主派生、仅用于展示的 `rules[].email.passConfigured` 布尔标记不参与新配置校验，也不会导入新配置；其他未知字段仍会阻止迁移并保留原文件。
- 0.5.2 适配 Cordis 4.2.1（DSH 0.3.0-rc.4）：内置功能的 `apply` 若返回普通诊断/运行对象，不再被当成非法 effect；带 `dispose()` 的对象会转换为合法清理函数。与“误启用未加载的新功能/旧配置迁移被阻断”不同，`mount: Invalid effect` 是挂载返回值兼容问题，更新后请完整重启宿主，无需重置配置。
- 0.5.3 继续适配 Cordis 4.2.1（DSH 0.3.0-rc.4）：当额度守护启动早于 `webServer` 就绪时，安全读取服务的回退路径不再触发未声明依赖的属性读取异常；路由仍通过延迟注入在服务可用后注册。`mount: cannot get property "webServer" without inject` 属于启动顺序兼容问题，更新后请完整重启宿主，无需重置配置或凭据。
- 0.5.4 完成「月度额度守护」界面重做：额度设置页改用 DSH 原生主题令牌的分组卡片、概览与无障碍进度条；侧栏额度卡、输入框摘要和预警弹窗统一样式，兼容亮/暗主题与窄屏。设置、授权与告警处理语义不变；更新后请完整重启宿主。
- 0.6.0 从管理器单包与功能清单移除额度守护（内置功能 11→10），源码、生成客户端与其管理器测试同步清理。旧 profile 的 `features.json` 若仍带 `ai-quota-guard` 开关，启动时会忽略该已知退役项，不挂载、不改写；其它未知开关仍会阻断迁移。如需额度守护，请单独安装对应插件；更新后请完整重启宿主。
- 0.7.0 适配 DSH 0.4.0-rc.1（Cordis 4.3）的关联服务命名：客户端读取和注入 `remote:settings`、`remote:models`、`remote:commands`、`remote:session` 时优先使用冒号键，旧宿主只提供点分键时回退。根包、管理器包与 10 个内置功能清单（含对应 peerDependencies）的 `engines.dsh` 统一为 `>=0.2.0-rc.1`：仅保留旧版本下界，不再因 DSH 发布新版本而仅凭版本号拒绝加载。版本门禁放宽不等于未来宿主 API 永不变化；若未来版本改动实际接口，仍需适配。
- 0.7.1 修复会话时间分组的内置客户端：桌面悬停、键盘导航聚焦或行菜单展开时，工作区名与相对时间让位给 dsh-ssh 分支和官方行操作，离开或关闭菜单后恢复；默认行尾依次为标题、工作区名、相对时间及固定标记。只调整插件自有节点与作用域样式，不修改官方或 dsh-ssh 的 DOM；退出、搜索接管与成员变化时清理干净。根包与管理器包版本递增为 0.7.1，时间分组内置功能递增为 0.1.3。

## 维护

功能客户端仍各自维护源码：`dsh-plugin-manager/src/features/<dir>/src/client.js`。修改后运行：

```bash
node dsh-plugin-manager/tools/build-builtin-client.mjs
node dsh-plugin-manager/tools/build-builtin-client.mjs --check
for f in dsh-plugin-manager/test/*.test.mjs; do node "$f" || exit 1; done
for f in dsh-plugin-manager/src/features/*/test/*.test.mjs; do node "$f" || exit 1; done
```

`src/client.js` 是生成产物（单 bundle 内嵌 10 个功能客户端工厂），请勿手改；模板在 `src/client.template.js`。宿主/界面详细说明见 [dsh-plugin-manager/README.md](dsh-plugin-manager/README.md)。
