# dsh-plugin-manager

DSH 0.3.0-rc.2 / 0.2.x 本地插件管理器，版本 **0.5.9**，内置 **11** 个可开关功能。**一个 bundle、一条激活行、一个 profile 依赖、无子包安装**。

## 架构

- 宿主入口 `src/index.js`：HTTP `/__dsh-plugin-manager/*`、诊断、生命周期；`src/builtin-features.js`：功能注册表（`FEATURE_DEFS` 11 项）、每 profile 状态、旧模型迁移、`ctx.plugin()` 内部挂载/卸载、设置桥 `feature-settings`。
- 客户端 `src/client.js` 由 `tools/build-builtin-client.mjs` 从 `src/client.template.js` + `src/features/*/src/client.js` 生成（当前 11 个工厂）。只有管理器注册到 DSH client module loader；功能客户端作为内部工厂嵌入并在启用时挂到管理器的「本地插件」设置页。生成脚本兼容箭头函数工厂与 `function (require)` 工厂；请勿手改生成品。
- 功能源码与测试在 `src/features/dsh-*/`；不再有 `sub-plugins/`，不写 profile `devDependencies` 或子插件激活行。
- 内置功能清单：`agent-preset-manager`、`composer-history-recall`、`composer-provider-label`、`esc-rewind`、`model-alpha-sort`、`notify-hub`、`session-time-bucket`、`session-title-regenerate`、`sidebar-footer-stack`、`terminal-font`、`ai-quota-guard`。其中 `ai-quota-guard`（月度额度守护，目录 `dsh-ai-quota-guard`）**默认关闭**。

## 状态与接口

- **开关**：`<profile>/.plugin-manager/features.json`（v2，仅版本元数据与开关 `switches[id] = boolean`），重启自动挂载已启用功能。正常启停不改宿主 `cordis.patch.yml` 或 `package.json`。
- **配置**：`<profile>/.plugin-manager/config/<feature-id>.json`，功能资源在 `<profile>/.plugin-manager/config/<feature-id>/`（`ai-quota-guard` 使用 `sources/` 声明与 `calendars/` 年历）。配置统一经配置桥读写，响应、GET 描述与变更结果使用同源脱敏视图；含原始敏感值（如明文凭据）或凭据引用的配置由宿主侧校验并拒绝/脱敏，不会原样回显给界面。配置写入的旧版本备份位于 `config-backups/<feature-id>/`。
- `GET /__dsh-plugin-manager/features` 列出功能与运行状态；`POST /__dsh-plugin-manager/set-feature-enabled {id, enabled}` 单功能实时挂载/卸载；`POST /__dsh-plugin-manager/set-features-enabled {ids, enabled}` 批量开启/关闭（状态一次持久化，按列表顺序挂载/卸载，未知 id 忽略，失败按功能隔离）。
- 内置功能面板支持逐项勾选、**全选 / 取消全选**（显示已选 n / 总数），以及按当前方向只处理可变更项的 **批量开启 (n) / 批量关闭 (n)**；批量完成后清空选择并提示刷新页面。
- `GET/POST /__dsh-plugin-manager/feature-settings` 为内置功能客户端提供原 `remote.settings.describe/update/replace` 等价的内部配置桥；支持 describe/update/replace/reset/reload/importOnce 等动作并透传修订。变更成功后返回脱敏值、来源、修订与 `changed`/`refreshRequired` 及是否已重挂；启用状态下，普通配置变化会重挂该功能；仅 `ai-quota-guard` 的 `sessionPanelMode` 显示偏好原地热生效，不重启守护、不丢已验证预算。`reload` 从磁盘重读配置，差异比较只在内部使用，响应中的 `settings`、`namespaces` 等与 describe 同源脱敏，不泄露原始敏感值或凭据引用。
- 旧模型升级：首次启动读取旧 `cordis.patch.yml` 中受管功能行（含 `disabled`、`config`）导入状态，先写同批脱敏备份再删除旧功能行、旧 `devDependencies` 键与链接点；其它插件行/官方 MCP 行与依赖不动。旧混合状态按预检、备份指纹校验、原子替换、回读顺序迁移到 v2 仅开关与独立配置；重跑零写入，失败不切半成品。

## 月度额度守护：接入边界与外部前置

- **只提醒，不拦截**：`ai-quota-guard` 读取本机声明与额度数据，在阈值、异常或未知时给出非阻塞提醒；不改发送、不改任务、不改所选模型。提醒为 **at-most-once**：宿主 claim 已消费而客户端按读时安全契约丢弃在途旧响应时，当天可能少提醒一次；不保证必达。
- **CodeMaker 内置适配器（0.5.5）**：来源资源 `<profile>/.plugin-manager/config/ai-quota-guard/sources/<name>.json` 可声明 `{ "schemaVersion": 1, "id": "codemaker-hub", "label": "CodeMaker 月度额度", "adapter": "codemaker-hub", "hubBinary": "<本机 CodeMaker Hub GUI 可执行文件>", "timeoutMs": 8000 }`。`adapter` 只接受 `codemaker-hub`；`hubBinary` 是必填的本机 helper 路径（也可在测试/受控集成时注入 runner，不读取环境变量），不保存令牌。声明解析为固定内部 target/path，授权摘要绑定 `adapter` 与 `hubBinary`；不能借声明改请求地址、请求头、项目或映射字段。
- **CodeMaker 数据路径与安全边界**：适配器先用 `execFile(hubBinary, ['hub-auth-helper','user-info'])` 在内存取得短期访问令牌，调用固定的官方 HTTPS 月度额度与当日成本两个接口（固定 `X-Auth-Project`），不打印/落盘 helper 输出和原始响应。月度额度提供总额、已用、剩余与账期；当日成本提供各模型金额，只有当日记录及官方同步时间存在时才生成今日花费行，缺记录不是 0 消耗。组合快照的 `asOf` 取两路中较旧的观测时间，适配器的独立新鲜度窗口为 75 分钟（月度更新较快、当日费用按小时级汇总）；其它来源仍为 15 分钟。该适配器的内置网络路径只用于这份固定适配器代码，不放开普通来源的 HTTP/任意 URL、请求头或通用凭据。
- **通用受控网络服务（普通来源需要）**：宿主可通过 Cordis 服务名 `quotaNetwork` 显式提供受控网络能力。管理器在挂载额度守护时只调用真实 `ctx.get('quotaNetwork')` 读取，并仅在结构合法时作为 `host.network` 传入：
  ```ts
  interface QuotaNetwork {
    trustedNetwork(): boolean                  // 仅严格 true 视为可信；抛错/缺省视为不可信
    fetchImpl?(url: string, init?: object): Promise<Response> // 与 transport 至少提供一个
    transport?: { get(request: object): Promise<unknown> }
    onTrustedChange?(listener: (trusted: boolean) => void): (() => void) | void
  }
  ```
  校验条件：对象（非数组）、`trustedNetwork` 为函数、存在 `fetchImpl` 函数或 `transport.get` 函数、`onTrustedChange` 若存在必须为函数。服务缺失或结构非法时不传 `network`，守护安全休眠（`getState()` 为 `ok:false, phase:'sleeping', reason:'transport-unavailable'`，`gaps` 含 `transport-unavailable` / `network-signal-unavailable`），不发起请求、不读取凭据；其余内置功能不受影响。不伪造全局 `fetch`、环境变量、静态 `true`、私网地址推断或通用凭据。
- **普通来源凭据**：只有普通来源声明显式引用凭据时才需要宿主凭据记录。守护在真实管理器挂载的 `ctx` 上只通过 `ctx.get('credentials')`（或 `ctx.credentials`）读取已授权来源的 `dsh-ai-quota-guard/<id>` `api-key` 记录（逻辑引用 `quota/<id>`）；解析失败时在发请求前关闭，不调用其它凭据解析/描述接口，不读取环境变量、登录缓存或模型配置。CodeMaker 适配器不使用这条通用凭据路径，其 helper 令牌只保留在内存。
- **生效路径**：守护经真实 `ctx` 订阅 `session/event`（`turn/end` 触发刷新）、通过 `webServer` 注册 `/__dsh-ai-quota-guard` 路由、并订阅 `onTrustedChange` 同步信任信号；不可信、失败或信任翻转时停止请求并清旧展示，恢复可信后再刷新。
- **界面状态**：HTTP 200 的正常休眠/未接入与真正的请求失败分开处理：没有受控网络、没有来源、未授权或不可信时保留安全的 `health` 状态并显示接入说明，不显示假金额、不发送告警领取；网络/HTTP/响应格式错误显示安全化错误与重试入口，不会永久停在「正在读取」。
- **会话面板额度卡（0.5.7）**：额度守护注册到 `conversation.session.panel.section`，是右侧会话面板中独立可折叠、可排序的「额度守护」分区，不再注册旧的 `sidebar.footer.action`，因此不与左侧底栏其他动作共享一行。`sessionPanelMode` 默认 `compact`（每个可信来源显示名称、可自由支配金额与剩余比例），可切换为 `detailed`（增加进度条、安全线、账单/查询时间及手动刷新）或 `hidden`（整个分区不输出）。分区内三态按钮先读取配置修订号再保存，不乐观改态；保存失败保留原显示并显示安全错误。隐藏后可在设置页恢复，旧的 `showSidebar` 字段保留读取兼容但不再控制显示。
- **额度分区持久空态（0.5.8）**：已取得合法 `display.panelMode` 后，即使设置保存触发功能重挂、宿主暂时返回空预算/未授权、或日费用尚未同步而不可用，简略与详细分区都保留标题、当前显示方式和三态按钮，并说明正在同步或暂不可用的安全原因；不展示旧金额、比例、进度条或告警。明确隐藏的分区在后续读取错误、离线期间也不重新出现，仍从设置页恢复；首次尚未获得任何有效宿主状态的加载阶段继续不渲染。
- **验证边界**：CodeMaker 路径在 0.5.5 以本机官方 helper、官方额度和当日成本接口的只读实测、隔离正式测试及真实 `createQuotaGuard` 联调验证；0.5.6 补齐适配器与普通 HTTPS 来源并存时的逐源传输、信任恢复及新鲜度窗口隔离，并用正式混合来源回归验证。普通来源仍只走宿主显式注入的受控传输与信任信号，缺少能力时该源保持关闭，不会借用 CodeMaker 的 helper/HTTPS 通道；CodeMaker 也不会因为普通来源断网或无传输而被全局停表。浏览器端状态与数据展示在完整重启后由用户确认。通用来源的宿主 `quotaNetwork` 与凭据写入仍是独立外部前置，隔离环境里的虚构账单、模拟网络/时钟与模拟凭据只用于验证通用路径。真实月度数据并非实时，旧于窗口或未校准日历时不会显示为可信预算。

- **显示偏好热生效（0.5.9）**：`ai-quota-guard` 的 `liveSettingFields` 仅列出无凭据、无后台副作用的 `sessionPanelMode`。管理器以脱敏后的有效配置比较变更前后视图（忽略默认值裁剪），若除该字段外全部相同，则只把新值交给现有额度守护的实时配置读取，不卸载/重挂功能，保留已验证预算与刷新调度；这类成功响应即使 `changed:true` 也明确为 `refreshRequired:false`、`remounted:null`。其它字段、其它功能以及包含运行时配置变更的混合更新仍完整重挂，原事务、修订冲突与回滚语义不变。

## 迁移与回退

- 迁移前备份位于 `<profile>/.plugin-manager/migration-backups/<stamp>/`，仅包含脱敏的管理数据（`features.json`、`cordis.patch.yml` 受管行、`package.json` 被移除依赖键及记录 `at`/`bytes`/`sha256` 的 `manifest.json`），不是完整 profile 备份。
- 回退步骤：**停止写入**（退出 DSH，或停用/卸载管理器）；核对同批备份目录 `manifest.json` 的指纹与备份文件；确认迁移后没有用户后续改动后才可恢复。**已有后续用户改动不能被备份覆盖**；程序内事务回滚同样只恢复磁盘字节仍等于本次写入内容的路径，其余跳过并报告。

## 测试

```bash
node dsh-plugin-manager/tools/build-builtin-client.mjs --check
for f in dsh-plugin-manager/test/*.test.mjs; do node "$f" || exit 1; done
for f in dsh-plugin-manager/src/features/*/test/*.test.mjs; do node "$f" || exit 1; done
```

隔离运行：使用临时 `HOME`/`USERPROFILE`/`DSH_HOME`/`TMP`/`TEMP`/`TMPDIR`，绝不读写真实 `~/.dsh/profiles/web`。`builtin-features.test.mjs` 覆盖配置桥（含真实 HTTP 回环 `reload` 脱敏）、第 11 项注册与默认关闭、真实管理器挂载下无 `quotaNetwork` 安全休眠、以及经 `ctx.get('quotaNetwork')` 注入受控测试服务的授权/刷新/信任翻转/session 事件/卸载清理；这属于隔离集成验证，不是真实网络或真实 DSH 进程验收。
