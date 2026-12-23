# dsh-plugins

DSH 0.3.0-rc.2 本地插件管理器（版本 0.5.9）。现在**只安装一个插件 `dsh-plugin-manager`**：11 个功能全部内置在管理器源码里（`dsh-plugin-manager/src/features/`），由管理器自己的「本地插件」设置页开关。**一个 bundle、一条激活行、无子包安装**。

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
- `ai-quota-guard` 月度额度守护（**默认关闭**；仅做预算提醒，不拦截请求，不改发送、任务或所选模型）

内置功能面板支持逐项开关，也支持勾选 + 全选/取消全选后批量开启/关闭（批量按钮上的数字是该方向真正会变更的项数）。

## 统一配置位置

- **开关**只写入当前 profile 的 `/.plugin-manager/features.json`（v2 仅含版本元数据与 `switches` 开关），不再修改 profile `cordis.patch.yml` 或 `package.json`。
- **各功能的普通配置与功能资源**位于 `/.plugin-manager/config/<feature-id>.json` 与 `/.plugin-manager/config/<feature-id>/`（例如 `ai-quota-guard` 的 `sources/`、`calendars/`），统一经管理器的 `feature-settings` 配置桥读取、按修订写入、重载与重置；敏感字段在返回和备份中以脱敏值表示，原文只保留在宿主凭据服务中。
- `ai-quota-guard` 默认关闭。0.5.5 起内置 `adapter: "codemaker-hub"` 来源：按声明里的 `hubBinary` 调用本机 CodeMaker Hub 官方认证 helper，仅在内存取得短期凭据，再以固定 HTTPS 请求读取官方月度额度与当日模型成本；不把 helper 输出、访问令牌或原始用户数据写入配置、日志或项目。其它普通来源仍要求宿主提供结构合法且当前可信的受控网络能力；缺失时安全休眠、不请求。声明了凭据引用的普通来源还须有宿主专用凭据记录，解析失败时在发请求前关闭。
- 启用后可在「设置 → 本地插件 → 额度守护」查看概览、预算分组、会话面板显示方式与数据源授权。额度卡独占右侧「会话面板」的一个分区，位于共享任务等内置分区之后，默认简略显示，可切换为详细或隐藏；面板内和设置页均可切换，隐藏后可从设置页恢复。旧左侧底栏不再注册额度卡；输入框右侧仍有紧凑摘要，触线提醒以右上角告警卡呈现。界面样式随客户端加载、所有选择器限定在额度组件内，沿用 DSH 亮/暗主题令牌；没有可信快照时显示状态与所需操作，不显示虚构数字或进度。

### 额度守护的使用边界与外部前置

- **只提醒**：额度守护读取本机配置的来源声明与宿主提供的额度数据，在阈值、异常或未知时给出非阻塞提醒；不拦截请求、不改模型、不改发送。提醒采用 at-most-once 语义：**不保证每次必达**；宿主 claim 已被消费而客户端按读时安全契约丢弃在途旧响应时，当天可能少提醒一次。
- **两条接入路径**：`adapter: "codemaker-hub"`（0.5.5）由内置适配器走 CodeMaker 官方接口，适合已安装并登录 CodeMaker Hub 的本机环境；它只接受固定适配器声明，不能通过声明改 URL、请求头或项目。通用来源仍由宿主显式 Cordis 服务 `ctx.get('quotaNetwork')` 提供受控网络与信任信号，缺失或非法时安全休眠（`phase: 'sleeping'`、`reason: 'transport-unavailable'` 等），不会回退到全局 `fetch`、环境变量、静态 `true` 或私网地址推断。服务契约、凭据读取约定见 [dsh-plugin-manager/README.md](dsh-plugin-manager/README.md)。
- **凭据与授权**：CodeMaker 适配器用本机官方 helper 的短期凭据，不写入磁盘，也不使用宿主通用凭据记录；普通来源若声明凭据引用，只从宿主 `credentials` 服务读取 `dsh-ai-quota-guard/<id>` 的 `api-key` 记录。两类来源都需在「额度守护」页显式确认声明摘要绑定后才会读取；测试里的虚构账单、模拟网络与模拟凭据只用于验证代码路径。
- **数据时效**：CodeMaker 适配器使用 75 分钟的新鲜度窗口（月度额度更新较快，官方当日模型成本按小时级汇总），并在展示/告警时要求快照时间、计算时间、当前北京时间账期与工作日历都有效。页面展示的是较旧的分源观测时间，不承诺日费用实时。官方当日记录缺失或同步时间尚不可用时不会伪造为 0；记录存在且标明完成同步时，空模型集合按 0 处理。通用来源仍使用 15 分钟窗口。
- CodeMaker 适配器只面向本仓库内置的固定官方接口；其它来源使用宿主显式提供的受控网络与凭据。本仓库不含账号、访问令牌或真实凭据样例。

## 迁移与回退

- 升级到 0.5.0+ 首次启动时，旧混合状态会迁移为 `features.json` v2 仅开关 + 独立配置文件；迁移前在 `/.plugin-manager/migration-backups/<stamp>/` 写出同批**脱敏**备份（`manifest.json` 记录 `at`、各文件 `bytes` 与 `sha256`，备份只含受管行/依赖键等的脱敏内容，不是完整 profile 备份）。旧版通知配置中由宿主派生、仅用于展示的 `rules[].email.passConfigured` 布尔标记不参与新配置校验，也不会导入新配置；其他未知字段仍会阻止迁移并保留原文件。
- 0.5.2 适配 Cordis 4.2.1（DSH 0.3.0-rc.4）：内置功能的 `apply` 若返回普通诊断/运行对象，不再被当成非法 effect；带 `dispose()` 的对象会转换为合法清理函数。与“误启用未加载的新功能/旧配置迁移被阻断”不同，`mount: Invalid effect` 是挂载返回值兼容问题，更新后请完整重启宿主，无需重置配置。
- 0.5.3 继续适配 Cordis 4.2.1（DSH 0.3.0-rc.4）：当额度守护启动早于 `webServer` 就绪时，安全读取服务的回退路径不再触发未声明依赖的属性读取异常；路由仍通过延迟注入在服务可用后注册。`mount: cannot get property "webServer" without inject` 属于启动顺序兼容问题，更新后请完整重启宿主，无需重置配置或凭据。
- 0.5.4 完成「月度额度守护」界面重做：额度设置页改用 DSH 原生主题令牌的分组卡片、概览与无障碍进度条；侧栏额度卡、输入框摘要和预警弹窗统一样式，兼容亮/暗主题与窄屏。设置、授权与告警处理语义不变；更新后请完整重启宿主。
- 0.5.5 接入 CodeMaker 月度额度与当日模型成本，并修正额度页把正常的“等待接入/不可用”误显示为永久「正在读取」的问题。新增 `adapter: "codemaker-hub"` 来源声明（仅 schemaVersion、id、label、adapter、hubBinary、timeoutMs，无凭据字段）；适配器只请求固定官方 HTTPS 地址，令牌经本机 Hub 的 `hub-auth-helper` 临时取得。需要预算路径时另可按公开全年节假日安排配置 `config/ai-quota-guard/calendars/<year>.json`；未校准日历时真实额度会被安全判为不可用，不显示为可信绿档。**0.5.6** 修复同一来源列表中 CodeMaker 适配器与普通 HTTPS 来源并存时，普通来源被错误地交给 CodeMaker 传输的问题：每源分别使用自己的传输、信任信号与新鲜度窗口（普通来源仍为 15 分钟，CodeMaker 为 75 分钟）。升级后完整重启 DSH 才能使用新适配器与状态界面。
- 0.5.7 将额度卡从左侧底栏移到右侧会话面板的独立「额度守护」分区，默认简略，支持详细、简略、隐藏三态；可在分区内切换，隐藏后可在「设置 → 本地插件 → 额度守护」恢复。配置新增 `sessionPanelMode`，旧配置无需手工修改；升级后请完整重启 DSH。
- 0.5.8 修复额度分区在切换到「简略」后短暂消失的问题：显示偏好保存会重挂功能，宿主尚未取得可信预算时前端过去直接不渲染；现在只要显示模式已知为简略或详细，即使正在同步、尚未授权或数据暂不可用，也保留分区、显示方式按钮和安全原因，不显示旧金额或进度；明确隐藏的分区不会因读取错误重新出现。午夜后官方当日费用尚未同步时仍严格不把缺失当成 0 或可信预算，同步恢复后自动重新显示可信数值。升级后请完整重启 DSH。
- 需要回退时：先停止写入（退出 DSH，或停用/卸载管理器），核对同批备份目录 `manifest.json` 中文件指纹与备份文件一致，再决定是否恢复；**如果迁移后已有用户后续改动，不得用备份覆盖**（程序内部的事务回滚也只会恢复磁盘字节仍等于本次写入内容的路径，遇到并发/后续改动会跳过）。功能配置的备份在 `/.plugin-manager/config-backups/<feature-id>/`，同样不应覆盖迁移后的新改动。

- 0.5.9 让额度守护的显示方式切换即时生效：仅修改 `sessionPanelMode`（简略/详细/隐藏）时不再重挂后台功能，保留正在运行且已校验的预算快照；响应为 `changed:true` 时同时给出 `refreshRequired:false`，不为纯显示偏好产生多余的重新读取或等待。调整预算、提醒开关、模型等实际运行配置仍按原事务保存并重挂。升级后请完整重启 DSH。

## 维护

功能客户端仍各自维护源码：`dsh-plugin-manager/src/features/<dir>/src/client.js`。修改后运行：

```bash
node dsh-plugin-manager/tools/build-builtin-client.mjs
node dsh-plugin-manager/tools/build-builtin-client.mjs --check
for f in dsh-plugin-manager/test/*.test.mjs; do node "$f" || exit 1; done
for f in dsh-plugin-manager/src/features/*/test/*.test.mjs; do node "$f" || exit 1; done
```

`src/client.js` 是生成产物（单 bundle 内嵌 11 个功能客户端工厂），请勿手改；模板在 `src/client.template.js`。宿主/界面详细说明见 [dsh-plugin-manager/README.md](dsh-plugin-manager/README.md)。
