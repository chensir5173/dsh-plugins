# dsh-plugin-manager — ACCEPTANCE

对照 `openspec/specs/plugin-manager/spec.md` 的每条 Requirement（原 delta 已归档于 `openspec/changes/archive/2026-09-09-add-plugin-manager/`）。标注「需真机」的项需在真实 DSH web profile + 浏览器里验证（本仓库自动化只覆盖纯逻辑/客户端注册层）。

## A1 面板列出仓库子插件并推导状态

- [x] 自动化：`deriveStates` 覆盖 已激活/已停用/旧布局/未激活/非插件目录 五态；面板按状态渲染徽标与控件（bundle.test「renders plugin rows…」）。
- [x] 自动化：非插件 `dsh-*` 目录被标 invalid，不提供激活（host-core scan 用例）。
- [x] 自动化：管理器自身不列入管理集（`listRepoPluginDirs` 排除 `dsh-plugin-manager`）。
- [x] 自动化：双根并集扫描与嵌套优先（host-core「sub-plugins/ nested layout」用例：仅有嵌套 / 半迁移并集 / 同名目录去重）。
- [x] 自动化：头部显示子插件目录（bundle.test「header shows the repo root and the scanned plugins root」）。
- [x] 需真机：设置 → 本地插件 → 「本地插件」tab 里列出的状态与 profile 实际一致；顶部显示仓库路径与子插件目录（2026-09-10 实测：面板截图 + `GET /list` → 200，6 个子插件全「已激活」，头部两行路径正确；2026-09-22 起入口从独立设置导航行改为「本地插件」一级入口的 tab）。

## A2 主开关激活/停用并持久化

- [x] 自动化：`upsertManaged` 停用=写 disabled、启用=移除 disabled、稳定 id、不动其它行（host-core transform 用例）。
- [x] 自动化：面板开关 POST `set-enabled`（bundle.test「toggling…」）。
- [ ] 需真机：停用一个带界面的插件（如 dsh-session-time-bucket）→ 宿主行为实时停止 + 面板提示刷新；刷新后其 UI 消失；重启 DSH 后状态保持。再启用 → 实时恢复 + 刷新后 UI 出现。
- [ ] 需真机：`dsh --profile web --dump-config` 中该子插件行 `disabled: true/false` 正确。

## A3 启用缺失依赖的子插件时自动安装

- [x] 自动化：index.js 的 `ensureDevDep` 逻辑（manifest 改写 + `pnpm install` + 失败回滚）经代码路径审查；devDeps 不进入 bundles 由 `planMigration` 用例断言（bundles 只剩 manager）。
- [x] 自动化：`staleLinkSpec` 报告陈旧 `link:`（正确 spec / 陈旧 spec / 非本包 三种返回）；`ensureDevDep` 修复时复用「备份 → 改写 devDependencies → `pnpm install` → 失败回滚」。
- [ ] 需真机：把一个从未安装的仓库子插件点启用 → 自动加入 devDependencies + 激活；安装失败（如路径错）出现错误卡片且状态不变、可重试。
- [ ] 需真机：让某子插件的 devDependency `link:` 指向旧路径（如目录移动后未重链），点启用 → 路径被改写为当前目录并安装成功、插件激活。

## A4 移除子插件

- [x] 自动化：`removeManaged` 删行/摘依赖、`dropDevDep` 路径审查；面板移除按钮仅对 active/disabled/inactive 显示。
- [ ] 需真机：移除后插件不再加载、devDependencies 摘除、重新启用可复装。

## A5 一键迁移旧布局

- [x] 自动化：`planMigration` 用例——旧 `dependencies`+bundles 布局迁移后：子插件进 devDependencies、bundles 只剩 `dsh-plugin-manager`、激活集合不变（停用的仍停用）、伞包条目被移除、已迁移 profile 为 no-op。
- [x] 需真机：一键迁移（2026-09-09 在 web profile 上执行）→ 激活集合不变、profile 内留下 `*.bak-<ts>` 备份。当前已是迁移后状态：`/list` `legacyDetected=false`，面板不再出现迁移横幅。

## A6 设置入口与生效模型

- [x] 自动化：注册 `settings.localPlugins.tab` id `local-plugins`、order 20、标签「本地插件」（**不再**注册独立 `settings.section` 导航行）；动作成功且目标带 client → 显示刷新提示且**不自动刷新**（bundle.test 两处断言）。
- [x] 需真机：设置 → 本地插件 里出现「本地插件」tab（面板实测打开；设置左侧导航不再有独立行）；非 legacy 布局下不出现迁移横幅（`legacyDetected=false`）。
- [ ] 未验证：仓库目录不可达时给出可读错误而非静默空列表。

## A7 子插件目录布局（sub-plugins/）

对照 `openspec/specs/plugin-manager/spec.md`「子插件目录布局与行 id 稳定性」（delta 已归档于 `openspec/changes/archive/2026-09-10-move-plugins-to-sub-plugins/`）。

- [x] 自动化：`pluginRootsOf` 在 `sub-plugins/` 存在时返回「嵌套根 + 仓库根」，不存在时只返回仓库根；`pluginAbsDirOf` 嵌套优先、未知目录回退扁平路径。
- [x] 自动化：`planMigration` 在嵌套仓库下写出的 devDep `link:` 指向 `sub-plugins/<子包>`（而非仓库根）。
- [x] 自动化：行 id 与层级无关（`rowIdOfDir` 既有用例；迁移不改行 id 由 `upsertManaged` 断言覆盖）。
- [x] 需真机：移动后 profile 中 `link:` 指向 `sub-plugins/<子包>`（`realpathSync` 实测），且 `dsh --dump-config --profile web` 的行 id 与 `disabled` 状态不变（profile `cordis.patch.yml` 与迁移前备份逐字节一致）。
- [x] 需真机：重启 `dsh web` 后面板列出全部 6 个子插件且状态正确（截图 + `GET /list` → 全 `active`、`installWhere=devDependencies`、`hasClient=true`）。
- [ ] 未验证：子插件自身界面功能不变（时间桶分组 / Esc 回退 / provider 两级选择器 / 历史召回 / 标题重生成 / 打开工作目录）——需人工点一遍。

## A8 开关写入合并与「正在应用」

对照 `openspec/specs/plugin-manager/spec.md`「开关写入合并与重应用可见性」（delta 见 `openspec/changes/archive/2026-09-10-batch-toggle-writes/`）。

- [x] 自动化：handler 级 harness（`test/debounce.test.mjs`：真 `registerHttp` + 假 web 服务器 + 临时 `$DSH_HOME`）——400 ms 窗口内对两个不同子插件各发一次开关，patch 文件**只被写入一次**，两行都落在同一次写入里；同一行关→开也只写一次并只保留最后一次目标状态。
- [x] 自动化：窗口内响应已带目标状态（面板不必等落盘）；`/status` 在窗口内报告 `pendingWrites ≥ 1`，落盘后归零。
- [x] 自动化：`mergeIntent` 覆盖语义与 `applyIntents` 恒等/新增行/不修改输入（`host-core.test.mjs`）；`pendingWrites > 0` 期间面板显示「正在应用」、不锁其它行、归零后自行撤下（`bundle.test.mjs`）。
- [x] 自动化：退出路径尽力落盘——排队后立即 dispose，意图仍写入 patch 文件。
- [x] 红能力：把 handler 临时换回「收到请求立即写」后，`debounce.test.mjs` 精确失败在 `two quick switches produced exactly ONE patch-file write`（2026-09-10 验证后还原）。
- [x] 需真机：连点手感——400 ms 内翻转两个子插件只出现**一次**界面卡顿（对照改前：每次点击各约 1 秒）；「正在应用」提示出现并在宿主恢复后自动消失。2026-09-10 实机实测（`probe-burst2.mjs`，两轮 burst）：各 1 次写入 + 各 1 次宿主阻塞（1080 / 1341 ms），POST 往返 52–68 ms，结束状态与 patch 文件 md5 均还原；提示条的显示与自动撤下由 `bundle.test.mjs` 断言（浏览器里仍可一眼复核）。

## 其它真机检查

- [x] 需真机：与 `dsh-mcp-manager` 共存——面板做几次开关/移除后，MCP 行仍在、MCP 面板仍正常。（2026-09-10 实测 + 用户真机确认：多轮开关后 patch 文件 md5 与操作前**逐字节一致**，据此 3 条 MCP 行 [CodeMap / Serena / gcp] 原样保留；MCP 面板由用户确认正常）
- [x] 需真机：`/__dsh-plugin-manager/status` 与 `/list` 均返回 200 且字段完整（`repoRoot`/`pluginsRoot`/`profileName`/`yamlResolved`/`legacyDetected`/`yamlError` 全在；2026-09-10 实测）。

## A9 本地插件不提供 bundle 安装路径（2026-09-10）

对照 `openspec/specs/plugin-manager/spec.md`「本地插件不提供 bundle 安装路径」（delta 见 `openspec/changes/archive/2026-09-10-retire-local-plugin-bundle-install/`）。

- [x] 仓库级扫描：6 个 `sub-plugins/*/package.json` 均无 `dsh.bundle`、目录内无 `cordis.patch.yml`、`files` 不再列它；仓库根无 `cordis.patch.yml`；管理器自身仍保留 `dsh.bundle`（它才是唯一本地 bundle）。**（2026-09-11 校订）** 原条目里「仓库根无 `package.json`」已不成立：根现在有一个 `package.json`，但它是**管理器的安装外壳**（同名、零依赖、只转发、不提供任何子插件激活行），不是当年的聚合伞包 `dsh-local-plugins`；该属性现由 `test/root-install-shell.test.mjs` 逐条强制，见 A11。
- [x] 隔离 profile 实测（`DSH_HOME` 指向临时目录，**未触碰运行中的 web profile**）：`dsh plugin --profile scratchy add <sub-plugins/dsh-esc-rewind>` → 只进 `dependencies`（`link:`），`dsh.profile.bundles` 仍只有 `@deepseek-ai/dsh-base`，CLI 打印 `dsh: warning: dsh-esc-rewind declares no dsh.bundle — installed as a plain dependency, not a profile layer`，exit 0。
- [x] 隔离 profile 实测：上述状态下启动该 profile 成功（进程存活、无 `duplicate loader entry id`）。
- [x] 隔离 profile 实测（陈旧布局的红能力对照）：把该子插件塞回 `bundles` → exit 1，报 `dsh: profile bundle "dsh-esc-rewind" declares no dsh.bundle in its package.json`（比改造前的 `duplicate loader entry id` 自解释得多）。
- [x] 改造前复现（同一隔离手法）：真 bundle 层 + 真 profile 层同 id → `duplicate loader entry id: esc-rewind`，exit 1；改造后该构造已不可能（没有包自带 patch 可被合并）。
- [x] 需真机：重启 `dsh web` 后 6 个子插件仍正常加载、面板仍显示「已激活」（本次只改 manifest 与文档，未改激活行与依赖）。2026-09-10 重启后实测：`GET /list` → 6 个全 `state=active`、`installWhere=devDependencies`、`valid=true`、`legacyDetected=false`、`yamlError=null`；宿主启动未报 `failed to import loader entry`（行解析不到会让启动直接失败，故无报错即可判为加载正常）。

## A10 批量全部开启 / 全部关闭（2026-09-10）

> ⚠️ **证据缺口（2026-09-11 整理文档时发现）**：本节多处 `[x]` 引用的 `test/batch-toggle.test.mjs` **从未入库**（`git log --all --` 查无此文件）。批量目前真实存在的自动化只有 `host-core.test.mjs` 的 `batchPlan` 纯逻辑用例与 `bundle.test.mjs` 的面板用例；凡「引用 batch-toggle.test 用例 N」的条目应视为**未验证**，直到该 harness 被补出来（可复用 `debounce.test.mjs` 的真 handler harness + `__setPnpmRunner` 桩）。

对照 `openspec/specs/plugin-manager/spec.md`「批量全部开启 / 全部关闭」相关 Requirement（delta 原稿见 `openspec/changes/archive/2026-09-10-add-batch-toggle-all/`）。

### 作用范围与计数口径

- [x] 自动化：`batchPlan` 六态全覆盖——开启方向 = `disabled` + `uninstalled`（后者带 `needsInstall`），关闭方向 = 仅 `active`；`inactive`/`legacy`/`invalid` 一律跳过并带机器可读 reason（host-core.test「batch switch planning」用例，含未知状态的兜底 reason）。
- [x] 自动化：`N` 口径——全激活时 关闭 N=全部、开启 N=0；混合现场 开启 N=2、关闭 N=1（同上用例）。
- [x] 自动化：非插件目录不计入 N、也不会成为目标（host-core 用例 + harness 里 `batchCounts.*.skippedInvalid` 断言）。
- [x] 自动化：不触碰其它插件的行——批量关闭后 `mcp-CodeMap`（insert 行的 config）、`cmhub-mcp-gcp`、`dsh-liquid-glass`（普通覆盖行 `disabled: false`）逐项结构性比对不变，且 profile `package.json` 与操作前逐字节一致（batch-toggle.test 用例 2）。
- [ ] 需真机：面板上两个按钮显示的数量与真实可作用项一致（重启 `dsh web` 后打开设置 → 本地插件，对照行状态数一遍）。

### 一次落盘、一次安装

- [x] 自动化：批量关闭 N 项 = 对 `cordis.patch.yml` **恰好 1 次** `writeFileSync`（harness 在共享的 `node:fs` 对象上计数，非采样估计），且 N 行 `disabled: true` 在同一次写入里落盘（batch-toggle.test 用例 2）。
- [x] 自动化：批量开启 N 项同样只写 1 次、且用不着安装时 `ranPnpm=false`（用例 3）。
- [x] 自动化：两个未安装子插件 → `pnpm` **恰好被调用 1 次**（`install`），两个 `link:` 一次写齐（用例 4）。
- [x] 自动化：合并窗口内的单行意图被「接管」——先 `set-enabled`（意图仍在队列）再批量，全程只写 1 次文件，最终状态 = 批量语义，`/status.pendingWrites` 归零（用例 7；同一次写入里既有排队意图也有批量目标）。
- [x] 自动化：无可作用项时不写文件（`noop=true`、写入次数 +0、N 项 `already-active` 逐条回报，用例 6）。
- [x] 红能力：把批量改回「逐项写文件」→ harness 精确失败在 `batch disable = exactly ONE patch-file write`（actual 7 / expected 1）；把安装改回「逐项安装」→ 精确失败在 `two missing plugins cost exactly ONE pnpm install`（actual 2 / expected 1）。两次演示后均还原代码并复跑全绿（2026-09-10）。

### 失败逐项回报

- [x] 自动化：`pnpm` 失败时未安装项报 `outcome=failed / reason=install-failed` 且带原因文案，已安装项照常落盘（`applied = N-1`），profile `package.json` 逐字节回滚（用例 5）。
- [x] 自动化：失败项在面板提示条里逐条呈现（插件名 + 原因），不是只给一个失败总数（bundle.test「batch failures are listed per plugin」）。
- [x] 自动化：写入失败路径走 `write-error` 分支并把 `lastFlushError` 写进诊断（代码路径审查 + `/status` 字段断言）。

### 面板交互与生效提示

- [x] 自动化：两个按钮渲染、N 文案取自 `/list` 的 `batchCounts`、N=0 时两个按钮都 `disabled`（bundle.test「batch toolbar…」）。
- [x] 自动化：确认框文案含数量与「旧布局跳过」提示；取消则**不发任何请求**（bundle.test 两处断言）。
- [x] 自动化：批量进行中（响应被挂起）每行开关 + 「一键接管/迁移」全部 `disabled` 且按钮显示「处理中…」，响应返回后自动解锁（bundle.test「the panel locks rows and migrate…」）。
- [x] 自动化：带 client 的子插件被批量改动后给出「刷新页面使界面生效」提示与刷新按钮，且**不**自动刷新（bundle.test「全部关闭…hints a reload」，`reloaded === false`）。
- [x] 自动化：旧布局插件在批量中被跳过并逐条回报 `legacy-layout`，`batchCounts.disable.count = N-1`、`skippedLegacy = 1`（batch-toggle.test 用例 8）。
- [ ] 需真机：点「全部关闭 (6)」→ 确认框 → 全部变「已停用」且只卡顿一次（对照逐行点 6 次的 6 次卡顿）；点「全部开启 (6)」→ 全部回来；面板顶部刷新提示出现，刷新后 6 个子插件界面全部消失/恢复。
- [ ] 需真机：`dsh --profile web --dump-config` 中 6 行 `disabled: true/false` 与面板一致，且 `mcp-*` 等其它行原样保留。
- [ ] 需真机：拖一个未安装的子插件目录进 `sub-plugins/`，点「全部开启」→ 只跑一次 `pnpm install`（观察耗时明显短于逐个启用），完成后该插件为「已激活」。
## A11 仓库根安装外壳与 `add <仓库根>`（2026-09-10 提出 / 2026-09-11 落地）

对照 `openspec/specs/plugin-manager/spec.md`「仓库根安装外壳让 git 地址可直接安装」（delta 与实测见 `openspec/changes/archive/2026-09-11-install-via-git-url/`）。

> **校订说明（重要，以免后人再被骗一次）**：本节最初写于 2026-09-10，但当天**只改了文档**——仓库根 `package.json` 与 `test/root-install-shell.test.mjs` 两个文件都没有被创建（`git show --stat ebc225d` 只含 README/AGENTS/spec/src 的改动）。所以 2026-09-10 那批「自动化 / 红能力 / 隔离 profile 实测」条目当时**指向的是不存在的文件**，已在此删除并按 2026-09-11 的真实复测重写。原条目里我这次**没有**重跑的部分（浏览器半定位算法 `nearestPackage` 分支逐行验证、base-only 进程存活 15 s、塞坏行的红能力对照）不恢复为「已验证」，改列在下方「未复验」。

- [x] 自动化：`dsh-plugin-manager/test/root-install-shell.test.mjs`（18 条断言，2026-09-11 全绿）覆盖——外壳 `name` === 管理器包名 === 客户端 `__ModuleLoader__.load({ id })` 注册的字符串；`main` 与 `exports["."]` 都落在包内 `src/index.js` 同一文件；`exports["./client"]` 与 `dsh.client` 与包内清单逐字段一致；`dsh.bundle.patch` 解析到包内 `cordis.patch.yml` 且该文件只插 `dsh-plugin-manager` 一行；仓库根无 `cordis.patch.yml`；外壳 `private`/`type: module`、**不声明任何依赖**、**不设 `files` 白名单**（会把 `sub-plugins/` 裁掉）、**不带 `dsh.profile.bundles`**、清单里任何位置都不出现子插件名；6 个子插件均不声明 `dsh.bundle`、无包自带 patch、不复用管理器包名；从「安装后布局」（`<pkg>/dsh-plugin-manager/src`）反推仓库根仍能扫到全部子插件。
- [x] 红能力（2026-09-11 逐条实跑，11 个变异全部判红、对照组全绿）：改外壳 `name`、删 `exports["./client"]`、删 `main`、转发指向不存在的文件、加子插件 `dependencies`、把 `dsh.bundle.patch` 指到根新建的 `cordis.patch.yml`、加 `files` 白名单、改 `dsh.client.platform`、去掉 `private`、删掉整个 `dsh.bundle`、给外壳加 `dsh.profile.bundles`；以及让某个子插件重新声明 `dsh.bundle`。
- [x] 等价性：`add <仓库根>` 与 `add <仓库根>/dsh-plugin-manager` 与 `add git+…` 三个入口写入同一个 `dsh-plugin-manager` 依赖键与同一条 bundle 层。
- [ ] 未复验（2026-09-10 声称过、本次未重跑，勿当作已验证）：`@deepseek-ai/dsh-client-modules` 两条定位分支（`nearestPackage` / `exports["./package.json"]` 兜底）的逐行复算；base-only profile 进程存活 15 s；往 profile 塞一行坏行以证明启动会失败。

## A12 用 git 地址安装本仓库（2026-09-11）

对照 `openspec/specs/plugin-manager/spec.md`「仓库根安装外壳让 git 地址可直接安装」。手法：`DSH_HOME` 指向临时目录 + 本地 `git clone --bare` 出来的 remote（`git+file://`），**全程未触碰运行中的 web profile**；`git+file://` 与 `git+https://`/`github:` 走 pnpm 完全相同的 clone→根目录即包 的路径，只有传输与鉴权不同。

- [x] 隔离 profile 实测：`dsh plugin --profile web add git+file:///…/realremote.git` → `dependencies` 恰好多出 **`dsh-plugin-manager`** 一个键（值为该 git 地址），无其它新键；CLI **不再**打印 `declares no dsh.bundle` 警告。
- [x] 隔离 profile 实测：`dsh.profile.bundles` = `["@deepseek-ai/dsh-base","@deepseek-ai/dsh-web-app","dsh-plugin-manager"]`——git 层只多这一条。
- [x] 隔离 profile 实测：`dsh --profile web --dump-default-config` 组合出 `# == dsh-plugin-manager` 层与 `- id: dsh-plugin-manager / name: dsh-plugin-manager`，exit 0，无 `duplicate loader entry id`。
- [x] 安装内容实测：hoisted 后 `node_modules/dsh-plugin-manager/` 就是整棵工作树（`sub-plugins/` 6 个子包、`dsh-plugin-manager/`、`package.json`…，无 `.git`、无 `node_modules`）。
- [x] 运行时定位实测：从安装目录跑 `repoRootOfPluginSrc(<pkg>/dsh-plugin-manager/src)` → `<pkg>`，`pluginRootsOf[0]` → `<pkg>/sub-plugins`，`listRepoPluginDirs` 得 6 个且 `readPluginMeta` 全部 `valid`、行 id 与仓库内一致。
- [x] 启用子插件实测：按 `ensureDevDep` 的写法把 `link:<pkg>/sub-plugins/dsh-esc-rewind` 写进 profile `devDependencies` 并按 `upsertManaged` 写激活行 → `pnpm install` exit 0，`dsh-esc-rewind` 被 hoisted 成指向 clone 内的链接并可 `resolve()` 到 `src/index.js`；`deriveStates` 报 `state=active`，其余 5 个 `uninstalled`。
- [x] 用户层组合实测：`dsh --profile web --dump-config`（含 profile 自有 `cordis.patch.yml`）出现 `- id: esc-rewind / name: dsh-esc-rewind`，exit 0。
- [x] 安装副本自测：在 clone 出来的安装目录里直接跑 `root-install-shell.test.mjs` → PASS（外壳随仓库一起分发且自洽）。
- [x] 红能力（反向对照）：把 remote 退回到**没有根 `package.json`** 的提交再 `add` 一次 → pnpm 用**仓库目录名**当包名（装出来叫 `pre.git`），`dependencies` 键是 `pre.git`，`bundles` **不变**，CLI 打印 `declares no dsh.bundle — installed as a plain dependency, not a profile layer`。这就是外壳存在的理由。
- [x] 换入口收敛实测：profile 先以 `link:D:/…/dsh-plugin-manager`（本机 web profile 的**现状**）装好管理器，再 `add git+…` → 同一个 `dsh-plugin-manager` 键的 spec 被改写为 git 地址，`bundles` 仍只有一条、`dependencies` 仍只有一个键，`--dump-default-config` 里 `- id: dsh-plugin-manager` 恰好出现 **1** 次，exit 0。
- [x] **真实 `git+https://` 传输实测**（2026-09-11，推到 `135ce6b` + tag `v0.1.0` 之后，隔离 `DSH_HOME`）：`dsh plugin --profile web add git+https://github.com/Chen5173/dsh-plugins.git` → exit 0，依赖键恰为 **`dsh-plugin-manager`**（pnpm 把 spec 归一化成 `github:Chen5173/dsh-plugins`），`bundles` = `[dsh-base, dsh-web-app, dsh-plugin-manager]`，**无** `declares no dsh.bundle` 警告；`--dump-default-config` 组合出 `- id: dsh-plugin-manager` 且只 **1** 次，exit 0；`node_modules/dsh-plugin-manager/` 是整棵工作树（`sub-plugins/` 6 个目录 + `dsh-plugin-manager/` + `docs/` + `openspec/`）。
- [x] 真实 tag 锁版本实测：`… git+https://…/dsh-plugins.git#v0.1.0` → 依赖键仍是 `dsh-plugin-manager`、spec 为 `github:Chen5173/dsh-plugins#v0.1.0`、`bundles` 恰一条。
- [x] 安装自测：在**从 GitHub 装出来的 clone**里直接跑 `root-install-shell.test.mjs` → PASS。
- [ ] 需真机（浏览器侧，无法在无 GUI 环境判定）：重启 `dsh web` → 设置 → 本地插件 出现「本地插件」tab、`GET /list` 列出 6 个子插件、启动日志无 `duplicate loader entry id` / `Cannot find package`。
- [ ] 需真机（私有仓库）：本仓库是 public，凭据面未覆盖。若日后转私有，pnpm 直接调用系统 git，需保证 git 侧有可用凭据（SSH key / credential helper）；失败形态预计是 git 侧鉴权报错而非 dsh 报错。
- [ ] 需真机：从 git 装的 clone 里在面板点「启用」某个子插件 → 面板显示「已激活」且其宿主行为生效（本项的链接与解析部分已由上面的自动化实测覆盖）。


## A13 批量全部移除（2026-09-18）

对照 `openspec/specs/plugin-manager/spec.md`「批量全部移除的作用范围与计数口径」「全部移除一次落盘、一次安装、失败可回滚」「移除后可重新启用并按当前目录重新定位」「批量操作的面板交互与生效提示」。动机：`linkSpecOf()` 写出的 `link:` 一律是**绝对路径**，profile 被迁移（换机器 / 换 `DSH_HOME`）后旧路径失效；`deriveStates` 只看键是否存在，所以陈旧链接仍显示为「未激活(仅依赖)」而**不会自愈**（单行开关的 `present` 守卫会跳过 `ensureDevDep`）。「全部移除」先清空痕迹，再重新启用即可按子插件**当前实际目录**重写链接。

- [x] 自动化：`removePlan` 纯逻辑六态混合现场——`active`/`disabled`/`inactive(仅依赖)` 三项计入 N，`uninstalled`/`legacy`/`invalid` 跳过且 reason 分别为 `not-installed`/`legacy-layout`/`invalid-dir`；全新现场 N=0；不改入参、容忍 `undefined`/`[]`/未知状态（host-core.test「bulk removal planning」）。
- [x] 自动化：`/list` 带 `batchCounts.remove.count`，且该口径与 `removePlan` 同源（batch-remove-all.test 用例 1 首条断言 + 用例 4 断言移除后降为 0）。
- [x] 自动化：一次「全部移除」= 对 `cordis.patch.yml` **恰好 1 次** `writeFileSync` + 对 `package.json` **恰好 1 次** + `pnpm` **恰好 1 次** `install`（在 `node:fs` 上打桩计数，非 mtime 采样）；全部受管行与依赖键消失、状态回到 `uninstalled`。
- [x] 自动化：不变式——`mcp-*` 行与 `dsh.profile.bundles` 逐字节保留，管理器自身依赖键 `dsh-plugin-manager` 不被摘除（batch-remove-all.test 用例 1）。
- [x] 自动化：排队意图被**丢弃**且如实回报——先 `set-enabled`（意图仍在 400 ms 窗口）再 `remove-all`，响应 `discardedIntents: 1`、总写入次数仍为 1，且等过合并窗口后没有迟到 flush 让该行复活（batch-remove-all.test 用例 2）。
- [x] 自动化：失败双回滚——pnpm 桩返回失败时 `package.json` 与 `cordis.patch.yml` 都逐字节回到操作前内容，两项均报 `failed`、无一项误报 `applied`，响应带可读 `warning`（batch-remove-all.test 用例 3）。
- [x] 自动化：noop 路径——无痕迹现场下 `noop: true`，patch/manifest 写入次数与安装次数均为 0，且全部项报 `skipped`（batch-remove-all.test 用例 4）。
- [x] 自动化：面板第三个按钮「全部移除 (N)」渲染、N 取自 `batchCounts.remove.count`、N=0 时 `disabled`；点击后确认框含数量与「源码目录保留」语义，只发一次 `POST /remove-all` 且**不带** `enabled` 字段；结果提示报出移除数量与「N 次未落盘的开关操作随行一起作废」；取消时**不发任何请求**（bundle.test「batch toolbar renders all three buttons…」「全部移除 confirms…」）。
- [x] 自动化：执行期间三个批量按钮 + 每行开关 + 「一键接管/迁移」全部 `disabled`（bundle.test「the panel locks rows and migrate…」）；改动含带界面子插件时给出「刷新页面使界面生效」且 `reloaded === false`（不自动刷新）。
- [x] 红能力（2026-09-18 逐条实跑）：把端点里的「一次 `dropDevDeps`」改成逐项 `dropDevDep` → harness 判红在「恰好 1 次 manifest 写入」（actual 2）；还原后再把 `dropDevDeps` 改成连跑两次 `pnpm install` → 判红在「恰好 1 次 pnpm install」（actual 2）。两次变异后恢复源码，全绿。
- [x] 隔离 profile 实测：本机 `~/.dsh/profiles/web` 的 `node_modules/js-yaml` 被 junction 进一次性 `$DSH_HOME`，**全程未触碰运行中的 web profile**、未起端口、未真跑 pnpm（`__setPnpmRunner` 桩）。
- [ ] 需真机：在真实 web profile 上点「全部移除 (6)」→ 确认框 → 面板 6 行全变「未激活」、只卡顿一次；随后点「全部开启 (6)」→ 6 个重新装上并按**当前** `sub-plugins/` 绝对路径写 `link:`，`dsh --profile web --dump-config` 组合成功、无 `Cannot find package`。
- [ ] 需真机：把 `DSH_HOME` 整体复制到另一路径后启动 → 面板显示「未激活(仅依赖)」（陈旧绝对路径）→ 点「全部移除」再「全部开启」→ 插件恢复且 `devDependencies` 里的 `link:` 指向**新路径**。这正是本功能要解决的场景，但需要一份可丢弃的真实 profile。
- [ ] 未复验：`openspec/specs/plugin-manager/spec.md` 中本次并入的 3 条新增 Requirement 与 1 条 MODIFIED Requirement 已由 `openspec validate plugin-manager --strict` 判为有效（2026-09-18），但**归档动作本身尚未执行**——归档需用户明确指示。

## A15 一键卸载（2026-09-22，变更 `2026-09-22-manager-self-uninstall`）

- [x] 自动化：`test/uninstall.test.mjs`（临时 `DSH_HOME` + 假仓库 + pnpm 桩）——受管行与指向本仓库的 `link:` 键被清空、管理器依赖键与 `dsh.profile.bundles` 条目消失、**其它插件的行/键/条目逐字节不变**、两份 `*.bak-<ts>` 存在、`pnpm install` **恰好一次**、源码目录仍在、第二次运行是 `noop`（零写入零安装）、`--dry-run` 两份文件逐字节不变、安装失败时报 `EBUSY` 并给出 `pnpm install --dir` 收尾命令且已完成的行/键清理保留。
- [x] 自动化：`/list` 暴露 `uninstall.command`（含脚本路径、`--profile <name>`、显式 `--yes`）与 `willRemove` 预览（行数/键数/管理器条目）；`debounce.test` 断言字段与形状。
- [x] 自动化：面板渲染「卸载管理器（含全部子插件）」块、计数文案与命令文本；点「复制卸载命令」把**宿主给的那条命令**写进剪贴板并提示"不会自动执行"，且**不调用任何卸载端点**；剪贴板不可用时降级为「请手动复制」（`bundle.test`）。
- [x] 红能力（2026-09-22 实测）：把脚本移开并把 `src/index.js`/`src/client.js` 还原成 `HEAD` → `uninstall.test` 因找不到模块报 3 处错、`debounce.test` `TypeError`、`bundle.test` 3 条红；恢复后 6 支管理器套件全绿、全仓 sweep 无回归。
- [ ] 需真机：面板点「复制卸载命令」→ 终端先跑一次不带 `--yes`（干跑）核对将删数量 → 带 `--yes` 执行 → 重启 `dsh web`：设置 → 本地插件 里不再有「本地插件」tab，启动日志无 `failed to import loader entry` / `Cannot find package`。
- [ ] 需真机：同一条命令再跑一次 → 报 `nothing to remove — already uninstalled (noop)`。
- [ ] 需真机：仓库源码目录（`D:\repo\dsh-plugins`）与各子插件目录仍在；按 README 重装管理器可恢复。

## A14 陈旧链接的自动检测与自愈（2026-09-22，变更 `2026-09-22-stale-link-selfheal`）

> **已被 A15 取代（2026-10-09）**：本节记录的是当时的实现事实。函数已改名 `linkStateOf → depStateOf`、`relinkPlan → repairPlan`、`staleLinkSpec → staleDepSpec`，检测对象也从「`link:` 指向对不对」变成「规格是否为 `workspace:` 协议 + workspace 锚点是否放行本仓库」；`linkState/linkDeclared/linkExpected` 字段相应改为 `depState/depDeclared/depExpected`，面板按钮改叫「修复依赖」。历史记录保留，逐条现状见 A15。**2026-10-10 的 A16 又把这条路线整体换成相对 `link:` 规格、锚点退役，最终形态以 A16 为准。**

- [x] 自动化：`linkStateOf` 判定矩阵——无键 / 正确 / 指向别处 / 目标不存在 / 连实际目录都不存在 / 非 `link:` 写法 / IO 抛错，且**仅大小写与分隔符差异算 fresh**（host-core.test 的 stale-link 分组）。
- [x] 自动化：`relinkPlan` 把「可自动修」与「只能提示」分开并给出计数，管理器自身不参与（同上）。
- [x] 自动化：**单行启用修复陈旧链接**——`link:` 指向不存在目录时启用 → 恰好 1 次 manifest 写 + 恰好 1 次 `pnpm install`，`link:` 被改写为当前实际目录，响应里该插件 `linkState` 回到 `fresh`；链接已正确时不写 `package.json`、不安装（debounce.test「陈旧链接：单行启用时修复」/「链接已正确」）。
- [x] 自动化：**面板「重定位」**——两条陈旧一起改写、恰好 1 次 install、响应 `relink.relinked.length === 2`、修完 `linkPlan.count === 0`；再点一次是 `noop` 且不再安装（debounce.test「面板『重定位』」）。
- [x] 自动化：**自动重定位一次 + 闩锁**——`__autoRelinkOnce` 恰好 1 次 install、`relinked.length === 2`、`lastRelink.source === 'auto'`；同一进程第二次调用被闩锁挡住（install 计数不变）；**关开关时不写不装**且 `autoRelink.skipped === 'disabled'`（debounce.test「自动重定位」）。
- [x] 自动化：面板横幅分区——计数 `检测到 N 条陈旧链接：M 条可自动修复、K 条需人工处理`、逐条「声明指向 → 当前实际目录」、开关关闭时提示、行内「链接陈旧」徽标、「重定位」按钮只在有可修项时出现；清空后横幅消失且无按钮（bundle.test「stale links…」）。
- [x] 红能力（2026-09-22 实测）：把三个源文件还原成 `HEAD` 版后跑新用例 → `host-core.test.mjs` 因缺少 `linkStateOf`/`relinkPlan` 直接崩、`debounce.test.mjs` 1 处 `TypeError`、`bundle.test.mjs` 2 条红（本次的横幅用例 + 另一在飞变更的设置入口用例）；恢复实现后 4 支全绿。
- [ ] 需真机：把某个子插件的 `link:` 手工改成不存在的路径 → 重启 `dsh web` → 启动日志/面板显示「已自动重定位 1 条」、`link:` 回到当前目录、安装恰好一次。
- [ ] 需真机：把某个子插件目录临时改名（目标缺失且无法确定）→ 只出现横幅「需人工处理」，**不写文件、不安装**。
- [ ] 需真机：设置页 `dsh-plugin-manager` 段关掉 `autoRelink` → 再制造陈旧 → 只检测与提示；打开并重启后才自动修。
- [ ] 需真机：`fresh` 现场启动前后对比 profile `package.json` 与 `cordis.patch.yml` 的 mtime —— 应**零写入**。

## A15 依赖声明去绝对路径：pnpm workspace 聚合（2026-10-09，变更 `2026-10-09-workspace-anchor`）

> **已被 A16 取代（2026-10-10）**：`workspace:*` 协议与锚点 glob 已退役。git 快照安装时锚点落在 `<profile>/node_modules/dsh-plugin-manager/sub-plugins/*`——pnpm 枚举 workspace 成员时**跳过 node_modules 下的路径**，于是 8 条 `workspace:*` 全部 `ERR_PNPM_WORKSPACE_PKG_NOT_FOUND`、install 退出码 1 → 回滚 → 面板「已开启 0 个本地插件 失败 8 项」。本段保留为历史记录，现状见 A16。

动机（用户原话）："当前项目不要再使用 link 绝对地址的方式来管理插件了，迁移的时候容易报错"。
做法：profile `devDependencies` 里每个受管子插件写成 `"<name>": "workspace:*"`（**不含路径**）；profile 的 `pnpm-workspace.yaml` 里由管理器维护**唯一一条**指向本仓库插件目录的 glob（`<repo>/sub-plugins/*`）。DSH 侧解析路径不变（profile `node_modules/<name>` → 仓库目录），patch 行的 name 仍是纯包名，所以设置页的标题/描述/图标照旧。管理器自身那条 `link:<repo>` 属于**安装入口**（`dsh plugin add` 写入），管理器不自行改写它——避免锚点出问题时把自己锁在外面。

- [x] 自动化：`workspaceDepSpec()` 恒返回 `workspace:*`；`isWorkspaceSpec()` 认 `workspace:` 前缀（`workspace:*` 与 `workspace:^` 都算就位）。
- [x] 自动化：`workspaceStateOf()` / `upsertWorkspaceGlob()`——空文档 `ok=false`；补 glob 后 `ok=true` 且再次调用 `changed=false`（幂等、零写入）；指向旧位置的 `<旧路径>/sub-plugins/*` 被替换，无关的 `packages/*` 与 `nodeLinker` 原样保留（host-core.test「workspace anchor」分组）。
- [x] 自动化：`depStateOf()` 判定矩阵——无键 / `workspace:*`+锚点 / `workspace:^` / 遗留 `link:` 绝对路径 / 版本号 / `file:` / 锚点缺失 / 目录不存在 / IO 抛错（host-core.test「dependency-state detection」分组）。
- [x] 自动化：`planMigration()` 把 `dependencies` 与遗留绝对 `link:` 规格一律改写成 `workspace:*`、补齐锚点 glob，并在锚点已就位时报 `workspaceChanged=false`（host-core.test 迁移分组）。
- [x] 自动化：`test/uninstall.test.mjs` 新增 workspace 场景——受管依赖键按**包名**识别（不再依赖路径），卸载时摘掉 `workspace:*` 键并只移除本仓库那条 glob，其它 glob/键逐字节不变。
- [x] 自动化：面板文案与端点改名（「依赖待修复」徽标、「修复依赖」按钮、`POST /__dsh-plugin-manager/repair`，旧 `/relink` 保留为别名）并改读 `repairPlan`（bundle.test「stale deps…」）。
- [x] 端到端实测（隔离 `DSH_HOME`、pnpm 用桩、**未触碰运行中的 web profile**）：profile 里放两条 `link:`（一条指向当前目录、一条指向 `D:/old/machine/...`）+ `pnpm-workspace.yaml` 只有 `packages: ["."]` → 宿主启动自检把两条都改写成 `workspace:*`、锚点补上 `C:/…/dsh-plugins/sub-plugins/*`（`nodeLinker`/`autoInstallPeers` 原样保留）、只跑一次 install；`/list` 两条都 `fresh`、`repairPlan.count=0`；`/repair` 幂等 noop；`/migrate` 把 bundles 收敛成只剩管理器并写激活行。
- [x] 迁移可行性实测（真实 pnpm 11.23 + 临时 profile）：`pnpm-workspace.yaml` 放行 `<repo>/sub-plugins/*` + 依赖写 `workspace:*` → `pnpm install` 成功（`Scope: all 11 workspace projects`），`node_modules/<name>` 与仓库目录**同 inode**（Windows junction），写文件到仓库侧立刻透过 `node_modules` 可见，`createRequire` 能解析 `package.json` / `.` / `./client`。仓库目录改名后 install 报 `ERR_PNPM_WORKSPACE_PKG_NOT_FOUND`，改回即恢复 —— 正是启动自检要覆盖的场景。
- [x] 回归：`host-core.test.mjs`、`bundle.test.mjs`、`uninstall.test.mjs`、`entry-config.test.mjs`、`root-install-shell.test.mjs` 全绿；`debounce.test.mjs` / `batch-remove-all.test.mjs` 因本机 `symlink EPERM` 无法跑（既有环境性红，与本次改动无关）。
- [ ] 需真机（A15 遗留项，已被 A16 的验收项取代）：在真实 web profile 上重启一次 → 面板横幅为 0。
## A16 依赖声明改用相对 `link:`：锚点退役（2026-10-10，用户选定方案 A）

动机：A15 的 `workspace:*` + 锚点方案只在「从仓库目录安装」的形态下验证过（`docs/change-reports/2026-10-09-workspace-anchor-change-report.md`）。git 快照安装时管理器被装在 `<profile>/node_modules/dsh-plugin-manager`，锚点 glob 因此写成该路径下的 `sub-plugins/*`；pnpm 枚举 workspace 成员时跳过 `node_modules` 下的路径，8 条 `workspace:*` 全部解析失败（`ERR_PNPM_WORKSPACE_PKG_NOT_FOUND`）→ install 退出码 1 → 回滚 profile `package.json` → 面板显示「已开启 0 个本地插件 失败 8 项」。错误文案也丢了：pnpm 把 `ERR_PNPM_*` 写在 **stdout**，而 `execPnpm` 只取 stderr（为空）→ 面板只显示兜底文案 `pnpm install failed`。

做法：依赖规格改成**相对 profile 的 `link:`** `"<name>": "link:./node_modules/dsh-plugin-manager/sub-plugins/<dir>"`——它指向 profile 里那份管理器拷贝（git 安装时就在 profile 里；本地检出安装时 `<profile>/node_modules/dsh-plugin-manager` 同样可达），所以**不含盘符、用户名与仓库绝对路径**；只有当该镜像目录不可达时才退回 `link:<插件绝对目录>`。`pnpm-workspace.yaml` 锚点机制退役：只保留**残留清理**（形状匹配本仓库的 glob 被删，其它 glob 与键逐字节不动，干净文件零写入）。就绪判据从「协议 + 锚点」变成「规格与期望**全等**」。旧的 `workspace:*` 键与遗留绝对 `link:` 都会在下一次启用/修复/迁移时被改写成新规格。

- [x] 自动化：`linkDepSpec(profileDir, meta, io)` 两形态——镜像可达 → 相对规格；不可达 → 绝对回退；`mirrorDirOf()` 对空 `profileDir`/空 `dir`/null meta 返回 null（host-core.test「dependency-state detection」分组）。
- [x] 自动化：`depStateOf(manifest, meta, expected, io)` 判定矩阵——无键/空串 → `absent`；规格与期望全等 → `fresh`；`workspace:*` / `workspace:^` / 遗留 `link:D:/old` / `link:./` / `^1.0.0` / `file:` → `stale-mismatch`；期望无法推导（目录缺失）→ `stale-mismatch`；规格对但目标目录不存在 → `stale-unresolved`；IO 抛错 → `unknown`。
- [x] 自动化：`retireWorkspaceGlob(doc, repoRoot)`——干净文档 `changed=false`（零写入）；残留下返回 `removed=[<glob>]` 且 `doc.packages` 只剩无关条目、`nodeLinker` 等键原样；清理后再调用 `changed=false`（幂等）；`packages/*` 这类无关 glob 保留（host-core.test「retired workspace anchor」分组）。
- [x] 自动化：`planMigration()` 把 legacy 绝对 `link:` 改写成相对规格、并在锚点有残留时报 `workspaceChanged=true` + `summary.retiredWorkspaceGlobs`；锚点已干净时报 `workspaceChanged=false`（host-core.test 迁移分组）。
- [x] 自动化：`debounce.test.mjs` 就绪即零写入——临时 profile 的可达规格下点启用/重定位不写 `package.json`、不跑 install；规格陈旧时恰好一次 install 且响应里回到 `fresh`。
- [x] 自动化：`uninstall.test.mjs` 覆盖两种 profile——相对 `link:` 布局（按包名识别依赖键、`workspaceChanged=false`、键被摘掉）与退役 `workspace:*` 布局（键与残留锚点 glob 一并清掉）。
- [x] 端到端实测（真实 pnpm 11.21.0 + 临时 profile，探针 `.tmp-probe/link-install.mjs`）：`devDependencies` 写 `"dsh-fake": "link:./node_modules/dsh-plugin-manager/sub-plugins/dsh-fake"`（目标就在 profile 的 `node_modules` 内）+ `pnpm-workspace.yaml` 只有 `packages: ['.']` → `pnpm install` 输出 `Done in 648ms using pnpm v11.21.0`、退出码 **0**；安装后 `node_modules/dsh-fake` 可被 `require` 加载；`package.json` 里的规格**未被 pnpm 改写**（`SPEC_UNCHANGED=true`）——就绪判据不会反复触发 install。
- [x] 修复：`execPnpm` 失败文案在 stderr 为空时回退 **stdout**，`ERR_PNPM_*` 不再被吞成 `pnpm install failed`。
- [x] 回归：7 支测试全绿——`host-core` / `bundle` / `debounce` / `batch-remove-all` / `uninstall` / `root-install-shell` / `entry-config`。其中 `debounce` 与 `batch-remove-all` 原本依赖 `fs.symlinkSync(realYaml, …, 'junction')` 让临时 profile 能解析 `js-yaml`，在受限 Windows shell 下 `EPERM`；改为「junction 失败则 `fs.cpSync` 复制」，语义不变（仍不改真实 profile）。
- [ ] 需真机：把 profile 里 `dsh-plugin-manager` 的 spec（当前钉在 `github:…/dsh-plugins#3b6640c`）更新到含本次修复的提交 → 重启 desktop profile → 面板「全部开启」8 项全部成功；`profile/package.json` 的 8 条子插件键变成 `link:./node_modules/dsh-plugin-manager/sub-plugins/<dir>`；`pnpm-workspace.yaml` 里那条旧锚点消失；`/status` 的 `workspace.ok === true`。

## A17 退役插件的存量清理：patch 行 + 依赖键 + 链接点（2026-10-10）

动机：2026-10-10 用户在 DSH 插件列表看到一个不该存在的 `hindsight-model` 幽灵条目、同时看不到新启用的 terminal-font——前者就是「退役只是从扫描里摘掉，profile 里的激活行还在」的存量问题（当次靠手工删行收尾）。本节把那次手工步骤固化成代码：退役一个插件后，每一个曾激活过它的 profile 在下次启动管理器时自动恢复干净。

做法：`host-core.js` 新增三个纯函数——`retiredRowIds()`（由 `RETIRED_PLUGIN_DIRS` 派生行 id，单一事实源）、`stripRetiredPatchRows(rows)`（复用 `removeManaged` 语义删激活行，干净时返回**原引用**作为零写信号）、`stripRetiredManifestKeys(manifest)`（`dependencies`/`devDependencies` 两侧删退休键，干净时原引用）。`index.js` 新增导出 `ensureRetiredSwept(c)`：形状对齐 `ensureWorkspaceRetired`（快照 → 纯函数剥离 → 真变了才备份再整文件重写，幂等零写入），但**绝不阻断安装**——`js-yaml` 缺失只跳过 patch 部分（键与链接照清），每步错误记入 `HOST_DIAG.retiredSweep`。接口点五个：宿主启动一次（`RETIRED_SWEEP_LATCH` 闩，先于 `autoRelinkOnce` 让自愈少跑 install）、`ensureDevDep`/`ensureDevDeps` 前置（必须先于 `readManifest`，防止旧 manifest 副本把已清键写回）、migrate 计划前（快照前清干净再算迁移）、`/status` 报 `retiredSweep` 字段。

Windows junction 识别是本次的硬骨头：pnpm 的 `link:` 目录在 Windows 落成 directory junction，而 Node 24 对它 `lstatSync().isSymbolicLink() === false`、`readlinkSync` 抛 `EINVAL`、`lstat` 与 `stat` 的 dev/ino 相同（lstat 直接报告 target 身份）——三条常规识别全灭。最终判据：junction 的 lstat dev/ino **等于本仓库源目录**的 dev/ino（NTFS 两个路径同 ino = 同一对象；目录硬链接在 Windows 实际不存在 → 必是 junction）；断链 = lstat 在而 stat 抛；真 symlink = isSymbolicLink。`rmdirSync` 对 junction 只删链接点（实测源目录完好）。`classifyNodeModulesLink()` 承载该判定，``node_modules` 下真实目录永远不等于仓库 dev/ino → 绝不误删。

- [x] 自动化：`retiredRowIds()` 派生顺序正确；`stripRetiredPatchRows` 删 ghost insert 行（含重复两行的合并语义）、override 行同样删、幸存行逐条不变、干净时同引用、入参不被改写。
- [x] 自动化：`stripRetiredManifestKeys` 两侧键全删、幸存键字节不变、干净时同引用、null/畸形形态不抛。
- [x] 自动化（`retired-sweep.test.mjs` 集成组，真 js-yaml 借自真实 profile）：三残留一次清完——junction 链接点被删且**仓库源目录完好**；patch 只少 ghost 行、manifest 只少退休键；备份恰好 2 份（patch+manifest）。
- [x] 自动化：幂等——第二遍 `changed=false`、零新备份（盘上 `.bak-` 计数不变）、`error=null`。
- [x] 自动化：无 js-yaml 的 profile → patch 部分跳过（`error` 含说明）、键清理照常执行、绝不抛出。
- [x] 回归：8 支测试全绿（原 7 支 + 本文件）；`ensureDevDep`/`ensureDevDeps` 前置清扫不改变任何既有断言。
- [ ] 需真机：desktop profile 里此前手工已清（hindsight 行/键/junction 全无）→ 重启后 `/status` 的 `hostDiag.retiredSweep` 为 `{ changed: false }`（幂等零写入被真实验证）；将来退役任何新插件时只加数组名，存量自动消失。

## A18 面板传输层的自诊断与降级（2026-10-13）

动机：2026-10-13 用户报「本地插件」面板红字 `Failed to execute 'json' on 'Response': Unexpected end of JSON input`。根因链是两端各缺一层：客户端 `load()` 先 `res.json()` 后判 `res.ok`（404 空体直接抛浏览器原生文案），宿主半把 `ctx.get('webServer')` 的 **null** 当成服务可用而静默不注册路由，且 `ctx.effect` 内注册抛错会冒泡拖垮整个 `apply()`（cordis 回滚本插件全部 effect）。本节把这条链上的每一环都变成「可见 + 不致命」。

做法：客户端 `load()` 改为 fetch try/catch → `res.ok` 前置 → `res.json()` 兜底 null，404 / 非 JSON / 断连分别给人话文案（`hostDown` / `hostNotJson` / `hostOffline`，zh/en 各 3 键）；宿主半 `apply()` 拆成外层 `apply()`（全 catch，记 `applyError` / `applyErrorStack`）+ `applyHost()`，settings 段与 `installSection` 各自 try/catch（记 `settingsError`），webServer 改幂等 `mountHttp()` + 真值判断 + `ctx.inject(['webServer'])` 兜底，`ctx.effect` 内 `host.register()` 抛错就地记 `httpSkipped` 并返回空 cleanup；新增 `writeHostDiag()` 把 HOST_DIAG 快照写到 `<profileDir>/.plugin-manager/host-diag.json` —— **仅当 `profileDir !== repoRoot` 且目录内含 `cordis.yml` / `cordis.patch.yml`**（否则单测与仓库根会被污染）。

- [x] 自动化：`bundle.test.mjs` 的 `listMode` 三态 —— 404 空体时面板出现 404 / 重启 DSH / 端点名提示，且**不出现** `Unexpected end of JSON input`；502 非 JSON 与 fetch 抛错各有专属文案。
- [x] 自动化：`entry-config.test.mjs` —— `get('webServer')` 返回 null 时 `httpMounted=false`、`httpSkipped` 含 webServer、`inject` 仍被调用（即不再「null 放行、永不兜底」）。
- [x] 自动化：服务 getter 抛错时 `applyError` 仍为 null（分段保护生效）、`settingsError` 记录原因、面板路由照常注册 1 条。
- [x] 自动化：`register` 抛 `webserver: duplicate route …` 时 `applyError=null`、`httpMounted=false`、`httpSkipped` 原样记录错误消息（不再回滚整个插件）。
- [x] 自动化：`installSection` 对外来 ns 抛 `No configurable plugin entry` 被记录（异步等 setImmediate 后断言）。
- [x] 自动化：诊断文件只在真 profile 写 —— 仓库根跑测试后不产生 `.plugin-manager/`。
- [x] 回归：管理器 7 支全绿（entry-config 9 checks、bundle / root-install-shell PASS）。
- [ ] 需真机：重启 DSH 后 `GET /__dsh-plugin-manager/list` 返回 200、面板正常列出子插件；若仍 404，`<profile>/.plugin-manager/host-diag.json` 的 `httpSkipped` / `applyError` 给出原因（该假设已于同日被证实：见 A19 —— 真凶是 js-yaml 5.x）。

## A19 patch 引擎兼容 js-yaml 4.x / 5.x（2026-10-13）

动机：A18 把「apply 抛错 → 路由被回滚 → 面板 404」变成可见之后，用户重启仍 404。`<profile>/.plugin-manager/host-diag.json` 抓到 `applyError: jsyaml.Type is not a constructor`（栈：`makeYamlEngine` ← `readWorkspaceDoc` ← `workspaceSnapshot` ← `applyHost`）。根因：desktop profile 顶层解析到的是 **js-yaml 5.4.3** —— 它**不是**本包的依赖，而是 **dsh-mcp-manager 的传递依赖**（pnpm hoisted 到 profile 顶层）；v5 移除了 `Type` 与 `Schema.extend`（改为 `defineScalarTag()` + `Schema.withTags()`），而 0.3.13 的 schema 构建写死在 4.x API 上；抛点又在挂 HTTP 路由**之前** ⇒ cordis 回滚本插件全部 effect。八支测试全绿是因为**每一支都注入假 engine**，从来没有真库建过一次 schema。

做法：`host-core.js` 新增 `buildPatchSchema()`（特征探测 `Type` + `JSON_SCHEMA.extend` → `flavor:'type-extend'`；`defineScalarTag` + `JSON_SCHEMA.withTags` → `'define-tag'`；都不认识 → 返回可读 error 而不抛）与 `probeYamlEngine()`；`makeYamlEngine()` 保留抛错契约，但调用点已被 probe 挡住。`index.js` 的 `requireProfileYaml()` 在 load/dump 之外增加**能力**校验（`reason: 'missing' | 'unsupported'`），`ensureYaml()` 遇 `unsupported` **不安装** `js-yaml@^4.1.0`（profile 那份是 dsh-mcp-manager 的传递依赖，覆盖它会连累别人的依赖树）；`applyHost()` 把诊断与全部 YAML 消费**后移到 `mountHttp()` 之后**，workspace 快照各自 try/catch；`/status` 与诊断文件新增 `yamlVersion` / `yamlFlavor` / `yamlError`。

- [x] 自动化：v5 形状 stub（无 `Type`）→ `probeYamlEngine` 报 `{ok:true, flavor:'define-tag'}` 且 `makeYamlEngine` 不抛；同文件断言旧代码路径 `new api.Type(...)` 在该形状下**确实抛** `TypeError`（证明该用例能抓住原 bug）。
- [x] 自动化：v4 形状 stub → `type-extend`，tag 名 / `kind:'scalar'` / `construct`·`predicate`·`represent` 与 v5 的 `resolve`·`identify`·`represent` 逐项等价；两族的 `load`/`dump` 都收到带 `!!js` tag 的 schema 且 `lineWidth: 120`。
- [x] 自动化：不可识别的四种形状 → `probeYamlEngine.ok=false` 且 error 文案完整（`unsupported js-yaml API: need 4.x (Type + JSON_SCHEMA.extend) or 5.x (defineScalarTag + JSON_SCHEMA.withTags)`），`makeYamlEngine` 抛同文案。
- [x] 自动化（真库）：本机 desktop profile 的真 **js-yaml 5.4.3** → probe ok / `define-tag`；`!!js` 标量 `dump→load` 往返 deepEqual；真 `cordis.patch.yml`（607 行 / 15957B）`loadText→dumpText→loadText` 无损（dump 出 15777B）。
- [x] 自动化（真 `apply()` + 一次性 profile）：js-yaml 为 v5 形状时 `applyError=null`、`httpMounted=true`、注册 1 条路由、`yamlResolved=true`、`yamlFlavor='define-tag'`、`yamlVersion='5.4.3'`、`workspace.ok=true`，诊断文件落盘且含 `"yamlFlavor": "define-tag"`。
- [x] 自动化（同上，不可识别的 js-yaml）：`applyError=null`、路由照挂、`yamlResolved=false`、`yamlError` 形如 `js-yaml@6.0.0: unsupported js-yaml API: …`，且**零安装**（`__setPnpmRunner` 计数不变）——不得为绕过它去覆盖别人的传递依赖。
- [x] 回归：管理器 8 支全绿（新增 `yaml-engine` 9 checks；`entry-config` 9 checks 在 `applyHost` 顺序调整后仍绿）。
- [ ] 需真机：`dsh plugin --profile desktop update` 拉 0.3.14 → 重启 → `GET /__dsh-plugin-manager/list` 返回 200、面板列出子插件；`host-diag.json` 的 `yamlFlavor` 应为 `define-tag`、`yamlVersion` 为 `5.4.3`。⚠️ 首次写 patch 会有一次性整文件 diff（v5 的 dump 与磁盘上 4.x 生成的文本同位置 64/606 行不同，语义无损），`*.bak-<ts>` 备份照旧产生。
## A20 profile 锚定：ctx.baseUrl 不是 profile 目录（dshmarket 热挂载的双实例，2026-10-14）

动机：用户报「明明功能界面的开关没有开启为什么功能是开启的」—— 面板顶部写「目标 profile .dsh-market」、8 个子插件全部显示未激活且开关是关的，但那些 tab 实际都在工作；点任一开关报 `copyfile '$DSH_HOME/profiles/.dsh-market/package.json' … ENOENT`。取证：dshmarket v1.66.15 的免重启热挂载（`src/hot.ts`：`HOT_DIR = '.dsh-market'`，写 `hot-<n>.yml` 后 `ctx.plugin(...)`）把本插件在**同一进程**里加载了第二次，条目 id `mkt-dsh-plugin-manager`、`ctx.baseUrl` = `<profile>/.dsh-market/`；两个条目解析到**同一个 `src/index.js` 文件 URL** ⇒ 模块级状态共享、`ctx.effect`/`register` 各一套，只有一个 fiber 抢到 `(kind:'prefix', path:'/__dsh-plugin-manager')`，输的那个在 `host-diag.json` 写 `register failed: webserver: duplicate prefix route '/__dsh-plugin-manager'`。0.3.14 的 `resolveContext()` 把 `fileURLToPath(ctx.baseUrl)` 当 profile 目录、`path.basename()` 当 profile 名 ⇒ hot 实例自认 profile `.dsh-market`，patch/manifest 指向不存在的 `$DSH_HOME/profiles/.dsh-market/`（列表空、开关 ENOENT），而 desktop 的 `cordis.patch.yml` 里 8 条子插件激活行才是「功能在跑」的真相源。

做法：`host-core.js` 新增纯函数 `profileAnchorOf(home, dir)`（以 `$DSH_HOME/profiles` 为根取相对路径首段，逐级上溯 ≤32 层；不在其下返回 null）与 `resolveProfile({home, baseUrlDir, configured, dirExists})`（优先级 = 显式 `config.profile` 且目录存在 → `baseUrl` 锚定 → 锚不上的原始目录 `baseUrl-raw` → 配置的 profile（目录不存在）→ 默认 `web`）；`index.js` 的 `resolveContext()` 改用二者，`patchFile` / `manifestFile` / `workspaceFile` **一律从 `profileDir` 派生**（显示名永不参与拼路径），并导出 `__resolveContext()` 供测试；`/status` 与诊断文件新增 `profileSource`；`httpSkipped` 在 duplicate 情形改写成「另一实例已占用该前缀」的原话。

- [x] 自动化（纯函数，`profile-anchor.test.mjs`）：锚定自身 / 尾分隔符 / `.dsh-market` 子目录 / `.dsh-market/hot-1.yml` / `node_modules/dsh-plugin-manager/dsh-plugin-manager/src/index.js` 深路径 / 其它 profile / 越界与空输入返回 null。
- [x] 自动化（优先级）：`configured` 且目录存在时胜出（`source:'config'`）；**陈旧的 `configured`（目录不存在）不敌 `baseUrl` 锚定**（本 bug 的正脸）；无法锚定的 baseUrl 目录原样使用（`source:'baseUrl-raw'`）；无 baseUrl 时回退默认 `web`；无 baseUrl 且 `configured` 存在时保留历史回退语义。
- [x] 自动化（端到端，真 `$DSH_HOME` + 真 `resolveContext()`）：`__resolveContext({}, 'file:///…/profiles/desktop/.dsh-market/')` → `profileName='desktop'`、`profileSource='baseUrl'`，且 `profileDir` / `patchFile` / `manifestFile` / `workspaceFile` **都不含 `.dsh-market`**；带 `config.profile='.dsh-market'`（目录不存在）仍得到 `desktop`；无 baseUrl 时得到 `web`（`source:'default'`）。16 checks。
- [x] 回归：管理器 9 支全绿（`host-core` / `bundle` / `debounce` / `batch-remove-all` / `uninstall` / `root-install-shell` PASS、`entry-config` 9 checks、`yaml-engine` 9 checks、`profile-anchor` 16 checks）。
- [ ] 需真机：装 0.3.15 → 重启 DSH → 面板顶部显示 `desktop`、列出 8 个子插件，开关状态与功能一致；`host-diag.json` 的 `profileSource` 为 `baseUrl`。若顶部仍显示 `.dsh-market`，看 `profileSource` 是否为 `baseUrl-raw`（即锚定未命中，需按自定义布局排查）。
- [ ] 需真机：热挂载再次把本插件加载第二次时，`host-diag.json` 的 `httpSkipped` 应出现 `another instance of this plugin already serves /__dsh-plugin-manager in this process — this fiber serves nothing (…)`（双实例可见，而非只剩一句 duplicate route）。

> 说明：dshmarket 的热挂载由第三方插件发起，本插件**不阻止**第二次加载，只保证任一副本都解析到同一个真 profile（因此 hot 实例写出的激活行与 bundle 实例读到的是同一份 `cordis.patch.yml`）。

## A21 单包集成 0.5.0：第 11 项、统一配置与额度守护接入（2026-12-22）

范围：本条对应 A11「单包集成、生成与回归」，依据本次变更契约第 36 行与隔离验收段。证据为隔离临时环境下的自动化复跑；**不包含**真实浏览器、真实 DSH 进程、真实网络、真实凭据或真实账单验收。

- [x] 版本与注册：根 `package.json` 与 `dsh-plugin-manager/package.json` 同步 `0.4.2 → 0.5.0`；`FEATURE_DEFS` 增至 11 项（新增 `ai-quota-guard` / 目录 `dsh-ai-quota-guard` / 默认关闭）；`features.json` v2 仍只存版本元数据与 `switches`，无 `cordis.patch.yml`/`dsh.bundle` 子包安装；`bundle`、`root-install-shell`、`upstream-compat` 的版本/数量/工厂清单断言已同步。
- [x] 生成与校验：构建脚本支持 `function (require)` 形式工厂并用函数替换器注入，避免源码中的 `$` 模式污染生成品；隔离重建 `dsh-plugin-manager/src/client.js`（11 个功能客户端工厂），`--check` 输出 `client.js is up to date (11 built-in feature clients)`，`node --check` 通过。未手改生成品或额度守护客户端源码。
- [x] 设置桥 reload 脱敏回归：以真实管理器 HTTP 注册 + 本机回环 `POST /__dsh-plugin-manager/feature-settings`（`action: 'reload'`）验证：盘上明文敏感配置被拒绝且响应不回显、修订不变；合法盘上改动（凭据引用/开关）reload 后 `changed:true`、`refreshRequired:true`、`remounted:true`、`revision` 前进，响应文本及 `namespaces` 不含原始敏感值与引用名；响应中的 `settings`/`namespaces` 与随后 describe 脱敏视图一致（仅 mutation 语义的 `refreshRequired` 额外字段不同）；再次 reload 无改动时 `changed:false`、`refreshRequired:false`、`remounted:null`、修订不变。已审计 update/replace/reset/importOnce 走 `buildWriteResult` 脱敏路径；`read()` 原值只用于内部差异比较，不进入响应。
- [x] 真实管理器挂载（无受控网络服务）：启用 `ai-quota-guard` 后功能成功挂载且 `active:true,error:null`；`getState()` 为 `ok:false, phase:'sleeping', reason:'transport-unavailable'`，`gaps` 含 `transport-unavailable` 与 `network-signal-unavailable`；全局 `fetch` 调用 0 次、凭据 `readRecord` 0 次；已注册 `/__dsh-ai-quota-guard` 路由；同时启用的另一内置功能不受影响。
- [x] 真实管理器挂载（`ctx.get('quotaNetwork')` 显式受控服务）：管理器真实 `mountOne` 挂载真实额度守护模块并传入受控测试网络。初始未授权零请求；经真实路由 `GET /state` 得 `ok:true,trusted:true` 与声明绑定摘要，`POST /authorize` 后仅发起 1 次受控 `fetchImpl` 到虚构账单地址，`Authorization` 使用专用作用域凭据（`readRecord('dsh-ai-quota-guard/<id>')`），展示 `authorized:true,status:'ok'`（未提供工作日历时为黄色，写入临时年历后为绿色符合“未校准不亮绿”契约）；响应不含凭据或目标地址。信任信号翻为 `false` 后进入 `sleeping/network-untrusted` 并清旧展示，期间 `session/event`（`turn/end`）不触发请求；恢复 `true` 后恢复刷新。卸载管理器后路由注销、`session/event` 与 `onTrustedChange` 订阅清理、守护 `phase:disposed`。以上账单、网络、凭据均为隔离夹具模拟，`quotaNetwork` 为外部前置契约，不称真实网络已接通。
- [x] 全量隔离回归：六变量（`HOME`/`USERPROFILE`/`DSH_HOME`/`TMP`/`TEMP`/`TMPDIR`）指向 A11 子目录、Node 以原生路径运行，逐文件执行 `dsh-plugin-manager/test/*.test.mjs`（11 支）与 `dsh-plugin-manager/src/features/*/test/*.test.mjs`（28 支），共 39 支全部退出码 0、日志非空（A12 独立复验同口径；此处计数已由 A12 报告 §7 勘误）；其中 `notify-hub` 的 `bundle`（1 项）与 `host-core`（4 项）因沙箱禁止子进程各如实记 skip（共 5 项跳过，未隐藏），其余 `node:test` 文件 0 skip，自定义 harness 无 skip 语义。`openspec validate unify-feature-config-and-quota --strict` 通过（exit 0，未修改 openspec）。`git diff --check` 仅报前序归档旧文件行尾空白（exit 2，未越界修改）与另一功能工作区 CRLF 提示；`git -c core.whitespace=cr-at-eol diff --check` 通过（exit 0）。
- [x] 脱敏与文档：当前树产品源码与生成品不含私有平台标识样例（`ai-quota-guard` 仅在其源码测试里保留负向断言正则，非产品示例；公开验收文档旧个人路径已改为占位）；三份公开说明已更新为 0.5.0/11 项、默认关闭与开启、统一配置位置、额度功能外部前置与受控网络契约、凭据读取约定、仅提醒不拦截不改模型、迁移/回退（停止写入、核对同批备份指纹、后续用户改动不得覆盖）及 at-most-once 已知边界。
- [x] 终审返工与独立复验（2026-12-22）：planner 终审发现三项客户端阻断后，preferences 先以真实链路红灯（28 通过、8 失败）复现并修复，再交付 36 项全过：触零时合法的 `red && free<=0 && gap===-free`（含 `0/0`）可被读时校验接受并弹出；仅在当前来源可信且新鲜恢复安全后清除其 dismissed，使同日同额风险重入再提醒一次；仅 `document.visibilityState==='visible'` 时领取，隐藏页仍轮询但不 POST、不领取且不清 dismissed，监听幂等并在停用/reset 解绑，在途领取不因隐藏重复或中止。根代理在新隔离目录 `lead-fix-r3`（六变量、A04 固定测试基址以内存预加载重定向到本轮，不修改被测测试）全量复跑 44/44 进程 rc0，其中 39 支正式测试全过；独立数值探针直接调用真实 guard、预算计算及告警落盘，由根代理隔离复跑 rc0（仅打印结果，不单独作为断言套件）；宿主 HTTP 处理器和双客户端交互由正式 R4-REAL 用例覆盖。数值链：101 绿 → 100 黄 → 0 红以 `0/0` 领取落盘 → 同日 −15 不再领取 → 次日再领取。verify3 的独立复验见 `A12/task16/T16-report.md`：39 支正式测试 rc0、独立新探针 63/63、真实数值链 rc0，三项阻断均关闭。最终关键哈希：额度源客户端 `baaafb7be5f847169b79c20920855aa972ad648ef6f05c2519387341aa6a97f5`，正式 bundle 测试 `3919aa9a416ef227538e6947ebd13289b3bfde0c6943276296def717879a1022`，单包生成品 `cc2f7a47cef8f4a4bb9fcc33ff711e87a3fad82a5a16dd1f2da90cf807531506`（651943 字节、11 factories，`--check` 通过）。旧轮次日志与报告保留不改。
- 口径补充：上一项全量回归的整项 skipped 为 5（notify-hub bundle 1 + host-core 4，均因沙箱禁止派生子进程）；另有 `notify-hub` 的 `sensitive.test.mjs` 中 3 处 harness 打印的部分降级不计入 skipped，却仍记在 21 个 ok 行内。因此「21 passed」只表示 18 条完整路径 + 3 条执行至 spawn 前的部分路径，不能写成完整子进程路径全部通过；受影响未验范围为真实子进程读取解析后的凭据值、退出码与占位符实际退出路径。本轮独立报告 §5 已追加勘误，旧报告/旧日志未改。
- [ ] 未验（真实环境）：真实浏览器与 React 渲染下的额度设置页、侧栏/输入框提醒与无障碍；未启动/重启本机 5173 真实 GUI。
- [ ] 未验（真实环境）：真实 DSH 进程内挂载与重启持久化；A09 宿主调度已独立验证，但本项仅用隔离管理器挂载路径复演，未在真实 profile 实跑。
- [ ] 未验（外部前置未交付）：官方宿主尚无 `quotaNetwork` 受控网络服务与凭据写入提供者；真实信任信号、认证传输、凭据/账单读取均未接入，休眠与模拟路径不等于生产可用。
- 已知限制：提醒为 at-most-once，不保证必达——宿主 claim 已消费而客户端按读时安全契约丢弃在途旧响应时，当天可能少提醒一次；不写成“必弹一次”。

## A22 旧配置迁移兼容：忽略 notify-hub 的展示派生布尔字段（0.5.1，2026-12-22）

动机：真实 `web` profile 从旧版切到本地开发版后，启动诊断停在 `builtinFeatures.migration = "blocked"`，界面提示 `configuration migration is blocked; legacy files were left unchanged`。只读复现确认，旧 v1 状态把 `notify-hub` 邮件规则的归一化展示标记 `rules[0].email.passConfigured` 一并保存，而新版严格 schema 不接受该展示字段，导致整个 profile 的迁移在预检阶段被安全拒绝，未写任何新配置或备份。

修复：`dsh-plugin-manager/src/config-migration.js` 的 `prepareLegacyDisplayFields(featureId, value)` 仅在内存中的迁移副本上处理 `notify-hub` 的规则：当 `email.passConfigured` 自有属性且为布尔值时删除它，再交给原有严格迁移/校验；不修改磁盘旧状态或备份原始内容，其他未知字段及同名的非布尔值仍阻断。根与 `dsh-plugin-manager` 包版本、相关安装断言和 README 同步至 0.5.1；未改额度客户端或生成品，未接触真实 profile、凭据或用户进程。

- [x] 先红后绿：`dsh-plugin-manager/test/config-migration.test.mjs` 新增回归，修复前仅真实旧布尔展示标记用例失败（17 通过、1 失败），修复后 18 通过、0 失败；覆盖旧配置成功迁移且新配置不含该标记、凭据引用原样保留、迁移备份保留旧展示标记、同名非布尔值和额外未知字段仍严格阻断且不写入。
- [x] 隔离回归：在独立 `HOME`/`DSH_HOME` 等目录下逐文件运行管理器 11 支与内置功能 28 支正式测试，39 支退出码均为 0；`config-migration` 18 通过、`builtin-features` 17 通过、`bundle` 6 项、`root-install-shell` 与 `upstream-compat` 各 4 项通过。首次未预置隔离 `DSH_HOME` 的 `sensitive.test.mjs` 被夹具拒绝，隔离重跑 23 行通过；该次环境夹具失败不计作产品回归。`node dsh-plugin-manager/tools/build-builtin-client.mjs --check` 与迁移文件语法检查均退出 0。
- [x] 独立只读复验：verify3 报告 `0-AI-WorkSpace/tests/quota-config/verify-migration-r4/report.md` 结论 PASS；独立探针 66/66 覆盖真实旧形态 `false`、多规则 `true/false/缺省` 混合、凭据引用与脱敏备份保留、8 类非法 marker/额外未知字段阻断且零写入、批次中后项非法时不部分导入、无 vault 明文 fail-closed、受控假 vault 迁移无明文残留、二次迁移零变更。根代理随后在 `fix-migration-r4/full-redirected` 以只读内存重定向重跑全部 39 支正式测试，全部退出码 0；此前根代理未重定向的两轮测试曾向 `A04/tmp` 写入 236 个临时目录，已按目录名与时间戳归因并只清理本轮新增项，最终重定向轮 `A04/tmp` 新增 0。记录见 `fix-migration-r4/leaked-A04-attribution.txt`。
- 验证边界：上述均为隔离自动化与受控假 vault，未读取真实凭据值、未修改真实 profile、未重启用户进程；是否已在真实 DSH 中成功迁移须待用户完整重启后由启动诊断与界面确认。

## A23 Cordis 4.2.1 挂载兼容：规范化内置功能 apply 返回值（0.5.2，2026-12-22）

动机：真实 `web` profile 迁移成功并启用 `ai-quota-guard` 后，功能卡片显示「已启用·未激活 / mount: Invalid effect」，启动诊断还显示 `agent-preset-manager` 同样挂载失败。只读核对安装版 DSH 0.3.0-rc.4 的 Cordis 4.2.1：`_execute` 把插件 `apply` 返回值当作生命周期 effect 校验，只接受函数、空值、thenable、可迭代对象；返回普通对象会抛 `TypeError("Invalid effect")`。`ai-quota-guard` 的宿主 `apply` 返回 `guard` 运行对象，`agent-preset-manager` 返回带 `describe()` 的诊断对象，两者被 `wrapFeatureModule` 原样透传，因而在 rc.4 挂载被拒；不是凭据、账单或配置内容错误。

修复：`dsh-plugin-manager/src/builtin-features.js` 新增 `normalizeFeatureEffect`，由 `wrapFeatureModule` 在调用原 `apply` 后规范化返回值：函数/空值保持；Promise 在解析后递归规范化；普通对象转换为可调用清理函数（若对象有 `dispose()` 则调用它），并把对象自身可枚举属性保留到该函数上，使既有 `describe()`、`getState()` 等诊断读取仍可用；原始类型返回值忽略。这样 Cordis 收到合法函数，同时额度守护的已有 `ctx.effect` 清理和诊断 API 都不改变。根与 `dsh-plugin-manager` 包、版本断言和两份 README 同步至 0.5.2；未改额度预算/客户端、配置迁移或真实 profile，未重启用户进程。生成品因客户端源码未变而哈希保持 `cc2f7a47cef8f4a4bb9fcc33ff711e87a3fad82a5a16dd1f2da90cf807531506`（651943 字节、11 factories），重建与 `--check` 均 rc0。

- [x] 先红后绿：`dsh-plugin-manager/test/builtin-features.test.mjs` 更新包装契约并新增 rc.4 返回值回归；修复前 `0-AI-WorkSpace/tests/quota-config/mount-effect-r5/red.log` 为 16 通过、2 失败（普通返回未规范化），修复后 `green.log` 为 18 通过、0 失败。覆盖带 `dispose` 的运行对象转为清理函数且保留诊断方法、纯诊断对象转合法空清理且保留 `describe()`、原始类型忽略、真实函数 disposer 保持身份、异步 Promise 解析后正常规范化。
- [x] 真实 Cordis 4.2.1 隔离探针：`0-AI-WorkSpace/tests/quota-config/mount-effect-r5/probe-cordis.mjs` 用安装版 `Context`、受控 `webServer` 和隔离临时 profile 挂载经包装的真实额度守护模块；修复后 `probe-cordis.log` 返回 `ok:true`、挂载期间 fiber state 2、路由注册 1 次、释放后路由已注销、最终 fiber state 4。探针不发起费用请求、不读真实凭据、不触碰真实 profile。
- [x] 隔离全量回归：六变量隔离并以内存 preload 重定向两处硬编码 A04 临时目录，39 支正式测试逐文件运行，`mount-effect-r5/full-redirected/result.txt` 为 `total=39 failed=0`、`summary.tsv` 全部 rc=0；`builtin-features` 18/0、`agent-preset-manager/config-enabled` 16/0、`config-rework2` 9/0。最终日志无 skip 标记：通知中心 bundle 32 项、host-core 65 项、sensitive 21 项完整通过。中间一次仅按普通对象丢值的尝试曾使预设配置 2 支失败，改为保留对象属性后通过；失败尝试见 `full-redirected-attempt1`。`node --check dsh-plugin-manager/src/builtin-features.js` 与候选文件定向 `git diff --check`（cr-at-eol）rc0。
- 验证边界：已证明安装版 Cordis 核心与受控真实模块可挂载/释放；尚未由代理重启用户的真实 DSH 进程或验证界面挂载后的真实截图、真实浏览器交互、真实费用网络/凭据/账单。0.5.2 生效需用户完整退出并重启 DSH；即使挂载生效，真实额度数字仍取决于后续接入的受控网络与数据源授权，不能把「插件已激活」写成「已接通真实账单」。

## A24 Cordis 4.2.1 启动顺序兼容：webServer 晚到时安全延迟挂载（0.5.3，2026-12-22）

动机：真实 `web` profile 完整重启并加载 0.5.2 后，`agent-preset-manager` 已恢复挂载，但启用 `ai-quota-guard` 的卡片出现 `mount: cannot get property "webServer" without inject`。只读启动诊断固化于 `2026-12-22T07:55:33.437Z`（pid 26328）：`migration: state-file`，唯一失败项为额度守护。安装版 Cordis 4.2.1 的插件上下文 Proxy 对未声明服务属性的读取直接抛错；`ctx.get(name)` 安全但服务尚未就绪时返回空，原 `serviceOf` 的兜底条件在 `try` 外读取 `ctx[serviceName]`，因而抢在 `ctx.inject(['webServer'], …)` 的延迟注入之前失败。这是宿主启动顺序兼容问题，不是预算、配置或凭据错误。

修复：`dsh-plugin-manager/src/features/dsh-ai-quota-guard/src/index.js` 的 `serviceOf(ctx, serviceName)` 将 `ctx[serviceName]` 兜底读取移入 `try/catch`，`ctx.get(name)` 与属性读取失败均返回 `null`。路由仍在无 `webServer` 时通过原有 `ctx.inject(['webServer'], …)` 延迟注册，就绪后注册并随 fiber 卸载清理；未改预算算法、告警客户端、配置迁移、凭据访问或外部网络契约。根与 `dsh-plugin-manager` 包、相关版本断言和两份 README 同步至 0.5.3；未重启用户进程、未修改真实 profile/凭据。

- [x] 先红后绿：`dsh-plugin-manager/src/features/dsh-ai-quota-guard/test/host.test.mjs` 新增严格 Proxy 回归，复现未声明属性读取抛错，验证早期 `ctx.get` 为空时不抛、只安排一次 `ctx.inject(['webServer'], …)`，服务到达后仅注册一条额度路由且卸载后失效。修复前 `0-AI-WorkSpace/tests/quota-config/mount-effect-r6/logs/red-host.log` 失败并抛出目标错误，修复后 `green-host.log` 为 36/36 通过、0 失败、0 跳过；旧 35 项未删除或跳过。首次绿跑的清理断言失败归因于假上下文不托管 fiber，测试按真实 fiber 卸载补执行 disposer 后通过，未放宽产品断言。
- [x] 真实 Cordis 4.2.1 延迟顺序探针：`0-AI-WorkSpace/tests/quota-config/mount-effect-r6/probe-late-webserver.mjs` 先以未提供 `webServer` 的安装版 Cordis `Context` 挂载经包装的真实额度宿主，再提供受控 `webServer`；日志 `logs/probe-late-webserver.log` rc0，`ok:true`、`routeRegistrations:1`、释放后 `routeCleaned:true`。隔离目录和虚构服务，不读取真实凭据或真实网络。
- [x] 根代理隔离全量回归：`0-AI-WorkSpace/tests/quota-config/mount-effect-r6/full-isolated` 使用六变量隔离与只读内存 preload 重定向两个旧测试的硬编码 A04 临时目录，`logs/summary.tsv` 与 `driver.log` 为 44/44 进程 rc0（39 支正式测试、2 项语法检查、bundle `--check`、OpenSpec strict、cr-at-eol diff 检查）。关键项：`builtin-features` 18/0、`root-install-shell` 4/0、`upstream-compat` 4/0、额度 `host` 36/0、`bundle` 36/0、`sensitive` 21/0；通知中心 `bundle` 32、`host-core` 65 均完整通过。应用生成品 `dsh-plugin-manager/src/client.js` 重建/`--check` 通过，11 factories、651943 字节，哈希仍为 `cc2f7a47cef8f4a4bb9fcc33ff711e87a3fad82a5a16dd1f2da90cf807531506`；额度宿主源码哈希 `5b4375d31934d80ddf0ffcd145a45ba38570ce35072ba11b69c428df088fa959`，正式 host 测试哈希 `33eb6bcc421407c11f87935397e039c284a57e6cf954ba7be9afa5fee1ee644a`。
- [x] 独立只读复验：verify3 报告 `0-AI-WorkSpace/tests/quota-config/mount-effect-r6/independent/report.md` 结论 PASS，基线 11 文件哈希自检全部一致、产品测试未改。其六变量隔离运行额度 alerts 12、budget 22、calendar 9、host 36、sources 38、transport 9、bundle 36 全过（均 0 fail/0 skipped），管理器 root-install-shell 4、upstream-compat 4、bundle 6 与 build `--check` rc0。独立真实 Cordis 探针 `independent/probes/late-webserver-independent.mjs` **12/12 PASS**：晚到主路径先挂载保持 active 且 0 注册，provide 后恰 1 条 prefix 路由 `/__dsh-ai-quota-guard`，真实注册 handler 对 `GET /state` 返回 200 JSON（无受控网络时真实 guard 安全 sleeping）；fiber.dispose 后路由 active=false、清理恰 1 次；未到先卸不再注册、早到一次注册。代码审阅确认同启动阶段 `ctx.get('credentials')`、`ctx.credentials`、`ctx.on('session/event')`、`host.network` / `quotaNetwork` 读取均有守卫，无其它未声明服务属性直读。
- 验证边界：取证覆盖真实安装版 Cordis 核心与受控测试服务，未在真实 DSH GUI 内重启验证本次 0.5.3，也未验证真实网络/凭据/账单或热替换服务。0.5.3 生效需完整退出并重启 DSH。额度配置界面视觉重做不在此条范围，另行等待用户确认设计方向后实施并验收。

## A25 月度额度守护界面重做（0.5.4，2026-12-22）

用户反馈启用后配置页为裸 HTML、与 DSH 主题不协调，并明确批准「原生风格设置面板」重做方向。范围仅本仓库额度功能客户端视图/样式与对应回归；不改预算、调度、告警或配置迁移语义，不提交/发布/归档，不接真实网络或凭据。

- 客户端 `dsh-plugin-manager/src/features/dsh-ai-quota-guard/src/client.js`（1854 行，sha256 `ea37db729294d28105ab530e8f0a6c3fc4d22318149b738806b5f379fe343867`）新增自包含 `QUOTA_STYLES` 与幂等样式生命周期；全套规则限定 `.dshq`，采用 DSH `--dsw-*` 语义令牌与亮/暗兼容回退，含焦点环、窄屏与降低动效。设置页重做概览、绿色/黄色/红色/未配置等状态、有效预算进度条（`role="progressbar"` 及 ARIA 数值）、分组预算/显示/授权、对齐操作条、确认模态；侧栏卡、输入框摘要、提醒卡同步统一视觉，同时保留所有旧 `data-quota-*` 和业务逻辑。
- 正式回归 `test/bundle.test.mjs` 由 36 增至 39 项（sha256 `56c78ef30c3bdf1fd4c275cd9555840d3a83df60f856d9f455f770402d6dbbd4`）：覆盖样式节点唯一注入/原地刷新/卸载移除与主题令牌、绿/红/空数据进度与 ARIA/文案、四个表面作用范围与契约共存。`0-AI-WorkSpace/tests/quota-config/ui-r7/bundle-ui-green.log` 为 **39 passed / 0 failed / 39 total**、rc0、无跳过；首轮两处为假 DOM 循环引用序列化与错误预期夹具问题，已纠正测试，不放松产品行为。
- 视觉/无障碍：从真实 `QUOTA_STYLES` 提取样式生成 9 页静态预览，`check_design` 以亮/暗主题及 390×844、627×485、1000×900 视口检查；首轮 102 条（小字号与状态/tertiary 对比）经统一字号下限、派生可读状态文字色后复检为 0 问题，无严重溢出/重叠。仅静态提取预览，不是实际 DSH 外壳截图。
- 生成品 `dsh-plugin-manager/src/client.js` 由仓库脚本重建：693404 字节、11 factories、sha256 `677519dc40d7a43eec8ccbd662a1a4f3574d0b1946ca2ca84fade7c61024c895`；`--check` 与 `node --check` rc0。根六变量隔离 + 只读内存重定向的 `ui-r7/full-isolated/driver.log` 为 **44/44 进程 rc0**（39 支正式测试、语法/构建校验、OpenSpec strict、cr-at-eol diff）；额度 bundle 39/0。
- 版本同步为 0.5.4（根与 `dsh-plugin-manager` package、两个版本断言与 README）；额度 README/ACCEPTANCE 同步说明 UI 结构、静态视觉证据与边界。
- 验证边界：未重启用户真实 DSH 进程，未验证真实 DSH Web 外壳中的像素/滚动/键盘交互、真实浏览器可见性切换或真实账单/凭据/受控网络；无头静态预览与虚构预算不能写成生产已接通。生效需用户完整退出重启后查看真实界面。
- 独立只读复验 verify3：PASS，无阻断缺陷；报告 `0-AI-WorkSpace/tests/quota-config/ui-r7/independent/report.md`。正式隔离复跑 quota bundle 39/0（无跳过）、host 36/0、manager bundle 6、root-install-shell 4、upstream-compat 4 与 build `--check` 均 rc0，源码/正式测试/生成品/版本哈希复验一致。独立探针首轮 69 项 61 pass/8 fail/2 errors，逐项归因于探针自身（CSS 扫描、旧别名作用域、覆盖不真实的 z-index/别名假设、只带 marker 的畸形夹具未清理、未等异步字段、未刷新状态）并修正；终轮 81/81 PASS。覆盖样式作用域/令牌/生命周期、7组进度边界与一位小数 ARIA、15类来源过滤和恶意 label 字面量、四表面旧契约及安全 sink。
- 非阻断观察：若外部人为预置仅带 `data-dsh-quota-styles="true"` 而无 id 的 style，`ensureQuotaStyles` 会复用刷新但不补 `id`，之后 `removeQuotaStyles` 按 id 无法移除；本插件创建的节点始终同时有 id/marker，正常生命周期不受影响，独立验收已记录为 OBS-1。本轮不为该人为畸形前置调整已验收产物。

## A26 修复额度页持久加载并接入 CodeMaker 月度额度（0.5.5 初版；0.5.6 混合来源修复，2026-12-22）

动机：配置文件生效后，真实页面长期显示「正在读取额度」。只读复现发现两层原因：后端在没有可用网络/数据源时返回正常 HTTP 200 `{ ok: false, phase: 'sleeping', ... }`，客户端把它误当读取失败并清空状态，界面没有可显示的休眠原因；同时，已启用且已配置的 DSH 环境中存在官方 CodeMaker Hub 与可用账户，但额度守护只有通用来源适配器，尚未实现 CodeMaker 的认证与月度/当日费用读取。本项同时修复状态显示并接入真实的 CodeMaker 月度额度与当日模型成本。

实现：

- 新增 `src/builtin-adapter.js`（额度功能目录内）。`adapter: 'codemaker-hub'` 是固定内置适配器，来源声明只允许 `schemaVersion`、`id`、`label`、`adapter`、`hubBinary`、`timeoutMs`，不能覆盖 URL、请求头、项目或字段映射；授权摘要同时绑定 `adapter` 和 `hubBinary`。官方 helper 由 `execFile` 以固定参数调用，返回的短期访问令牌仅保存在内存，不写日志、配置或仓库；固定请求官方 HTTPS 月度额度与当日成本两个接口，不跟随重定向，限制响应大小与超时，错误路径不包含原始响应或令牌。月度接口提供总额/已用/剩余/账期/观测时刻；当日接口提供各模型成本和同步时刻。缺少当日记录、空同步时间或非法金额时拒绝该次响应，不伪造成 0。组合快照的 `asOf` 取两个观测时刻中较旧者，所有当日模型行共用该时间。适配器的快照新鲜度窗口为 75 分钟（月度更新较快、官方日费用按小时级汇总）；普通来源仍为 15 分钟。
- `src/sources.js` 在通用来源解析边界识别内置适配器，保持普通来源声明、HTTPS 限制与授权绑定语义；`src/index.js` 仅在发现内置适配器声明时自动装配该固定适配器的受控读取，没有内置声明时仍保持原有显式 `quotaNetwork`/凭据/传输契约和 fail-closed 行为。不会回退到全局 `fetch` 或环境变量读取凭据。
- 客户端对 HTTP 200 的正常不可用状态保留受限的 `state.health` 影子（只含安全阶段/原因/缺口，无金额或来源详情），清除旧可信快照、提醒、授权与待领取状态，停止告警领取并按 5 分钟间隔重试；真实 HTTP/网络/非法响应仍进入安全错误态。设置页区分未接入服务、等待受控网络、等待凭据、尚未接入数据源与暂不可用，提供仅 GET 的重新读取/重试，不再永久显示「正在读取」。只有可信、新鲜、已授权、账期与日历均有效且通过原读时校验的预算才显示金额与进度、才参与告警。
- 初版将根与 `dsh-plugin-manager` 版本及安装断言、根与管理器 README、额度 README 同步到 0.5.5；独立复验发现 R8-D1 后，最终版本升至 0.5.6 并同步上述位置。生成品 `dsh-plugin-manager/src/client.js` 由仓库脚本重建：669376 字符写入、702303 字节（UTF-8、无 CRLF；此前 693404 为误记的旧值，已更正）、11 factories，sha256 `a2a0b971812bddbc37e668b4157a8860703ea5b4c184685bd75c00a25a560a6b`；额度客户端源码 sha256 `9d16aa8c3ae5c52acce78ddd5d209c4540d6eee1451945e0b8bf294db15b5fde`，适配器 sha256 `d382642c54a47a5102bb991d10a6e2ae5c1776b3a37c2402ee1114cc8c828534`。`build-builtin-client.mjs --check` rc0。

验证：

- 前端接入状态回归先红后绿：`0-AI-WorkSpace/tests/quota-config/A16/logs/red.log` 中新增状态项失败，`green.log` 为 **43 passed / 0 failed / 43 total**；旧 39 项金额、授权、告警、可见性与生命周期保护仍通过。适配器正式测试 `test/codemaker-hub.test.mjs` **5/5** 通过，覆盖固定声明与摘要绑定、官方双接口映射与时间取旧、错误/缺少同步时间的 fail-closed、真实 `createQuotaGuard` 自动装载与授权，以及内置适配器与普通 HTTPS 来源混用时的逐源传输、信任暂停/恢复和 75/15 分钟独立窗口；预算、告警、宿主、来源与传输原测试同时通过。
- 根代理在 `0-AI-WorkSpace/tests/quota-config/final-r8/full-isolated-056` 以六变量隔离和内存路径重定向运行最终全量：`driver.log` 为 **45/45 rc0**（40 支正式测试、2 项语法检查、bundle `--check`、OpenSpec strict、cr-at-eol 差异检查）。额度合计 **174** 项通过：alerts 12、budget 22、bundle 43、calendar 9、codemaker-hub 5、host 36、sources 38、transport 9；管理器 `bundle` 6、`builtin-features` 18、`root-install-shell` 4、`upstream-compat` 4，通知中心 `bundle` 32、`host-core` 65、`sensitive` 21 均完整通过，日志无跳过或降级。
- 真实只读接口验证：在本机已登录的官方 CodeMaker Hub 环境中，以官方 helper 的短期内存令牌调用官方月度额度与当日成本接口成功；均返回 HTTP 200 和有效账户数据，归一化得到月度总额/已用/剩余、公司日历工作日、两档 Flash 的当日花费与 21 行模型成本。未将令牌、原始响应或真实用户字段写入仓库/日志。最初探索性使用 Hub 本地同步缓存时发现其观测时刻会超过普通新鲜度窗口，故生产代码改为读取同源官方双接口，旧探索脚本与接口仅留作排查证据，不属于运行时依赖。
- 真实接入联合冒烟：`0-AI-WorkSpace/tests/quota-config/real-integration/smoke-real.mjs` 使用仓库真实 `createConfigStore`、真实 `createQuotaGuard`、真实官方 helper 与官方接口；在用户授权的真实 web profile 写入 `sources/codemaker-hub.json`，经正式 `guard.authorize` 确认绑定后，守护进入 `phase: active`、`trusted: true`、`gaps: []`，来源已授权且预算 `complete/calibrated/usable/trustworthy` 均为 true、`stale: false`、级别 green、双 Flash 今日花费已识别。公开 2026 大陆节假日和调休日历经写入 `calendars/cn-2026.json` 并用真实预算引擎验证零 issues；未校准日历时原实现保持 yellow/不可信，不伪造绿色。
- 真实配置与备份：用户已授权的真实 web profile 中，原预算文件备份于 `real-integration/backup/ai-quota-guard.before-codemaker.json`，更新 `guaranteeModels` 为两档 Flash 并保留其他偏好；新增固定源声明 `config/ai-quota-guard/sources/codemaker-hub.json`、年度日历 `config/ai-quota-guard/calendars/cn-2026.json`，授权记录由正式 guard 写入 `.plugin-manager/ai-quota-guard/authorizations.json`。仓库不含本机 helper 的真实路径、令牌或账户数据；上述文件均在仓库外。未改真实模型配置、其他功能配置或宿主官方配置。
- 混合来源修复先红后绿：`test/codemaker-hub.test.mjs` 新增混合回归；修复前 `0-AI-WorkSpace/tests/quota-config/codemaker-r8/fix-mixed-red/test.log` 为 4 通过/1 失败，修复后 `fix-mixed-r1/logs/codemaker-hub.log` 为 5/5 通过、0 失败/0 跳过。`src/sources.js`、`src/refresh.js`、`src/index.js` 将传输、可信状态与新鲜度判断下沉到每条来源：内置适配器只走固定 CodeMaker 通道、信任与 75 分钟窗口，普通 HTTPS 来源只走宿主显式受控传输、信任与 15 分钟窗口；混合模式顶层 `staleAfterMs=null`，顶层 `capabilities`、`phase`、`gaps` 是可运行来源的汇总，不代表每条来源都可用，普通来源状态应看该源的 `status`、`budget` 与刷新 `skipped` 原因。
- 最终独立只读复验（task-18，verify3）：**PASS，无阻断缺陷**；报告 `0-AI-WorkSpace/tests/quota-config/verify-codemaker-r8/r2/report.md`。其六变量隔离复跑额度 174 项（bundle 43、codemaker-hub 5、host 36、sources 38、budget 22、alerts 12、calendar 9、transport 9）与管理器 `bundle` 6、`root-install-shell` 4、`upstream-compat` 4 全 rc0，`--check` rc0、15 项基线哈希运行前后一致。旧 `mixed-sources` 探针原样为 9/11，两个失败均为对旧缺陷行为的旧期望；只修正旧期望的 adapted 版 11/11，新独立探针 `independence-r2` 41/41。独立探针首轮失败均归因于夹具/假设并只修正探针；终版覆盖逐源传输/信任/窗口隔离、在途断信取消、适配器 HTTP 503/helper 失败隔离、16 分钟仅普通过期刷新而适配器不回退、76 分钟两源各自过期并恢复，以及仅普通来源时不装载 helper 且保持 fail-closed。
- 非阻断观察：普通来源缺少传输或信任时，混合模式顶层 `capabilities`/`phase`/`gaps` 仍按可运行来源汇总，普通来源自身的不可用只体现在该源记录与触发结果；客户端不消费顶层 `capabilities`，该语义已补入额度 README。另一项是信任恢复或断信时逐源自动调度与全局 `syncTrust` 末尾触发可能重叠，实测普通来源恢复时重取 2 次、健康适配器同时多取 1 次；仅多 1–2 次只读请求，无功能、安全或窗口错误，留作后续优化。独立探针为合成服务/时钟，不代表真实浏览器界面；真实 UI 最终由重启确认。

边界：官方日费用是小时级汇总，采用「两路较早观测时间 + 75 分钟窗口」而非实时；超过窗口或账期/日历无效时不展示可信金额。正式全量隔离与真实接口/守护联调均已完成，但最终运行中进程需用户完整退出重启以加载 0.5.6（初版为 0.5.5），重启后的真实 DSH Web 外壳视觉/交互验收由用户确认；未以本插件写入/刷新任何平台凭据，仅由官方 helper 临时提供短期令牌。通用来源的宿主 `quotaNetwork` 与凭据写入仍为独立外部前置，不因 CodeMaker 专用适配器被宣称已交付。

## A27 额度卡迁入会话面板并支持简略、详细、隐藏（0.5.7，2026-12-22）

- **需求与范围**：用户要求把左侧额度卡移到右侧会话面板、支持简略/详细/隐藏，并避免左侧卡与其他底栏动作排在同一行；随后明确选择「移走旧侧栏卡，只保留会话面板」和「默认简略」。根与 `dsh-plugin-manager` 版本均升至 **0.5.7**，管理器安装、上游兼容断言及根/管理 README 同步；未提交、发布或归档，未改真实 profile、凭据或网络配置。
- **配置与宿主投影**：`config-schema.js` 的 `ai-quota-guard` 新增 `sessionPanelMode`（`compact | detailed | hidden`，默认 `compact`）；旧 `showSidebar` 保留为读取兼容字段，避免已有配置被严格校验阻断。额度宿主 `src/index.js` 规范化该枚举，`getState().display` 改为 `{ panelMode, composer }`，不再投影旧 `sidebar`。管理器 `feature-settings` 的既有修订冲突、脱敏与回读逻辑不变。
- **界面**：`dsh-ai-quota-guard/src/client.js` 新增会话面板分区，注册到 `conversation.session.panel.section`（`id: ai-quota-guard`、`order: 400`、独立 `额度守护` 标题），并移除 `sidebar.footer.action` 注册。默认简略只显示每个可信来源的名称、可自由支配金额与剩余比例；详细额外显示状态、无障碍进度条、安全线、账单/查询时间及刷新按钮，并在红档显示可自由支配负数；隐藏时组件不输出内容，宿主隐藏整个分区。分区内三态按钮先读取 `feature-settings` 修订号再保存，写失败不乐观切换、不自动重试，显示固定安全错误。设置页以同一配置枚举替代旧侧栏开关，可从隐藏恢复为其他模式；输入框摘要和右上角告警保持原有语义。
- **正式测试**：`dsh-ai-quota-guard/test/bundle.test.mjs` 移除对旧侧栏槽位的期望，新增 R7-1/2/3：默认简略/详细完整/隐藏无输出及旧宿主 display 回退；修订保存、三态切换、设置页恢复；写失败保持原显示与无重试。首轮新用例为 43 通过/3 失败，其中两处是夹具未重新轮询或选择器不唯一，另发现详细红档缺少可自由支配负数展示；修正夹具并补齐该展示后最终 **46 passed / 0 failed / 46 total**。`host.test.mjs` 更新为 36/36，通过规范化及投影断言（包括旧 `showSidebar` 字段兼容）；`config-store.test.mjs` 23 项通过，覆盖默认 `sessionPanelMode: compact`。
- **全量与证据**：六变量隔离、只读重定向至本轮目录的 `0-AI-WorkSpace/tests/quota-config/panel-r9/full-isolated-057` 最终 `driver.log` 为 **45/45 rc0**（40 支正式测试、2 项语法检查、生成品 `--check`、OpenSpec strict、差异检查），`logs/summary.tsv` 45 条均 rc0。额度合计 **177** 项通过：alerts 12、budget 22、bundle 46、calendar 9、codemaker-hub 5、host 36、sources 38、transport 9；管理器 bundle 6、builtin-features 18、root-install-shell 4、upstream-compat 4 亦通过，无跳过或降级。早期定向首跑证据在 `panel-r9/bundle-r7-first.log`、修正后为 `bundle-r7-green.log`。
- **构建与边界**：用仓库脚本重建统一 `dsh-plugin-manager/src/client.js`：677971 字符写入、711130 UTF-8 字节、11 factories，sha256 `7b81a48140ba9418df5750370271c2440b91a7fcad1881fc1cba9f1c5b8608e1`；额度客户端源码 sha256 `dae2f2fae1e21955fe8381433b394fe2dd52c25c5d51f1a8559a40fbe8506d40`，额度 bundle 测试 sha256 `031030fe3a2f031c0774707290efd1b6fdaaf5dbe7a70bd756fbb24352171a98`，`build-builtin-client.mjs --check` 与语法检查通过。验证采用假 React/假文档与真实客户端源码，不是实际 Chromium 像素或键盘走查；未重启真实 DSH。用户需完整重启后确认新版仅出现在右侧会话面板且三态持久化。
- **独立复验（task-19，verify3）**：**PASS，无阻断缺陷**；报告 `0-AI-WorkSpace/tests/quota-config/verify-panel-r9/report.md`。独立只读核验生成品仅注册 `conversation.session.panel.section`、不含 `sidebar.footer.action`；源码、测试与 12 项基线哈希前后一致，文档计数与实测相符，无真实路径或密钥样式明文。六变量隔离逐文件重跑额度 177 项（bundle 46、codemaker-hub 5、host 36、sources 38、budget 22、alerts 12、calendar 9、transport 9）及管理器相关测试全部 rc0、无跳过/降级；独立探针 86/86 rc0，覆盖默认简略/详细/隐藏、红档 0/0、旧宿主回退、修订冲突 409、GET/POST 失败安全保态与不重试、未授权/陈旧/过期/不可信数据 fail-closed，以及各次持久化与设置页恢复。隐藏后仍监控与领取预警由正式用例覆盖并实跑通过。非阻断观察仅为旧版验收对照表历史文字、旧宿主兼容回退的非对称默认，以及尚未做真实 Chromium/DSH GUI 视觉、键盘或折叠拖拽验收；这些不改变 PASS。

## A28 修复简略模式下额度分区消失（0.5.8，2026-12-23）

- **现象与定位**：用户在 0.5.7 中把会话面板额度分区从「详细」切到「简略」后，整个分区连同切换按钮消失。真实配置写入于 2026-12-22 23:52:38（本机时间）；备份保留旧设置，当前文件只剩非默认的 `guaranteeModels`。这是 `config-store.update` 校验合并后按 schema 默认值裁剪（`pruneStored`）的正常结果，`sessionPanelMode: compact` 与默认真/空显示项不落盘不等于保存失败。配置变更会触发管理器卸载并重新挂载功能；重挂启动阶段宿主可能先返回 `active/trusted` 但 `sources` 为空或预算尚未生成。跨过午夜后，官方日费用响应中当日记录存在但 `synced_at: null`（00:37 的只读适配器探针得到 `TransportError.code='invalid-response'`），适配器按原安全契约拒收未完成同步的日费用，临时清空预算。旧前端在 `validEntries` 为空时直接 `return null`，因此重挂空档及午夜数据暂不可用都会表现为整个分区消失。
- **修复范围**：只修改额度功能客户端 `src/client.js` 与正式 `test/bundle.test.mjs`。客户端记住宿主最近一次结构合法的 `display.panelMode`（旧宿主 `display.sidebar` 继续兼容）；取得显示方式后，简略/详细在无 host、空来源、无有效预算、休眠/错误或未授权时仍渲染会话面板分区与三态工具栏，只显示不含金额/比例/进度的安全不可用原因。明确 `hidden` 时仍返回空，并在后续离线、休眠或读取错误时不闪回，必须从设置页恢复。第一次获得合法宿主投影前仍返回空；不乐观切态，不更改授权、告警领取、监控和可信预算校验。
- **安全与数据语义**：未放宽 `validBudget`、`validateBudget`、`validEntries` 或适配器。午夜当日费用未同步时继续拒绝把缺失/空 `synced_at` 当作 0，不显示过期的可信金额；恢复同步后下一次成功轮询重新显示。适配器正式负例未放宽，预算/告警/宿主/来源/传输算法未改。
- **红绿测试**：`test/bundle.test.mjs` 46 → **48 passed / 0 failed / 48 total**。先增加 R8-1（重挂空来源、`invalid-response` 无预算、未授权）与 R8-2（正常简略→休眠→恢复→HTTP 500→明确隐藏跨错误不闪回→详细不可用仍保留壳与刷新入口），修改前 `0-AI-WorkSpace/tests/quota-config/panel-r9/bundle-persistence-red.log` 为 46 通过/2 失败；初版修复后 `bundle-persistence-green-a.log` 有 12 个旧空态断言仍期待 `null`，统一改为验证安全不可用分区不变量（呈现空态、无金额/比例/进度/来源行、无告警、三态按钮仍在；显式 hidden 仍为 null），没有删除保护；`bundle-persistence-green-b.log` 最终 48/0，无跳过或因夹具报错降级。
- **构建与版本**：根与 `dsh-plugin-manager` 包版本 **0.5.8**，`root-install-shell.test.mjs`、`upstream-compat.test.mjs` 的版本断言及根、管理器、额度功能 README 同步。用仓库构建脚本重建统一 `dsh-plugin-manager/src/client.js`：写入 681036 字符、UTF-8 无 CRLF **714721 字节**、13957 行、11 factories，sha256 `1c4ca5092334a8772f5a0b59d92798e3864439be6f5f5c0ea8effd5cb81f0c8d`；`--check`、统一生成品语法检查、额度客户端源码语法检查均 rc0。额度客户端源码 2184 行/131492 字节，sha256 `46b380ffd6fc2e5927d61aecc585ff2fd251b7c34da19168199dd4b9fc3eb31f`；额度正式 bundle 测试 3333 行/203940 字节，sha256 `550d59a86a9a0843d95562f58e0b310c00a0bdd586e85db05437fd8d241032cb`。
- **隔离全量**：`0-AI-WorkSpace/tests/quota-config/panel-r9/full-isolated-058/logs/summary.tsv` 共 46 行（表头 + 45 条结果），45/45 退出码 0（40 支正式测试、2 项语法检查、生成品 `--check`、OpenSpec strict、cr-at-eol 差异检查）；日志文件 46 个（含 summary）。独立复验指出根运行器未保留 stdout 的 driver.log，不能再把终端回显当已落盘文件；以 summary.tsv、逐进程日志及 verify3 独立重跑为准。额度正式测试合计 **179** 项通过：alerts 12、budget 22、bundle 48、calendar 9、codemaker-hub 5、host 36、sources 38、transport 9；管理器 config-store 23 项、builtin-features 18、root-install-shell 4、upstream-compat 4 等全部通过。运行器使用六变量隔离与只读内存重定向硬编码 A04 测试目录，不改正式测试。额度 bundle 日志确认 `48 passed, 0 failed, 48 total`，codemaker-hub 负例仍通过，无跳过/降级。
- **独立复验（task-20，verify3）**：**PASS，无阻断缺陷**；报告 `0-AI-WorkSpace/tests/quota-config/verify-panel-r9/r3/report.md`。独立六变量隔离正式复跑：额度 179 项（bundle 48、codemaker-hub 5、host 36、sources 38、budget 22、alerts 12、calendar 9、transport 9，均无跳过/降级）、manager config-store 23、bundle 6 checks、root-install-shell 4、upstream-compat 4、`--check`、OpenSpec strict 与定向 diff check 全 rc0；8 项基线哈希一致。独立探针最终 **281/281** rc0，覆盖 18 种空/失效状态（壳、三态控件可达、零金额/比例/进度/告警、compact 无内部刷新、detailed 仅一枚 GET 型刷新）、一致宿主的持久 hidden 跨离线/休眠/错误/恢复、权威切 compact 仅安全壳、未授权/陈旧/不可信数据拒绝及监控/告警未放宽。初版严格探针 276/279 的三处失败均构造“持久化仍 compact、仅手工把非可信/休眠响应 display 改为 compact”的不一致宿主；真实宿主各阶段均投影当前持久化模式。非阻断观察：`rememberPanelMode` 对任何结构合法的 display 都更新记忆，未再筛选 trusted/active；真实一致宿主不触发闪回，且即便不一致响应也仅可能显示无数字的安全壳、无告警/旧值，后续可选加固。
- **未验与边界**：未修改真实 profile、真实授权、凭据或运行进程；修复对用户生效须完整重启 DSH。验证使用真实客户端源码、真实额度/设置 HTTP handler、假 React/假文档与受控时钟，不是实际 Chromium/DSH GUI 截图；午夜真实观测来自只读官方接口探针，重启后用户真实会话面板中的恢复行为由用户确认。未提交、发布或归档。

## A29 切换额度显示方式不再重挂后台守护（0.5.9，2026-12-23）

- **反馈与根因**：0.5.8 后用户反馈从「详细」切换到「简略」时，先前有数据的额度面板立即出现「额度数据暂不可用」，等待数十秒才可能恢复。只读核对配置与日志确认：三态切换提交 `sessionPanelMode` 更新，而管理器原先对任何 `changed:true` 的启用功能都执行卸载并重挂；新守护在启动后异步刷新预算，即时 `pollState` 可能读到尚无预算的中间状态。0.5.8 只保证安全壳不消失，未消除显示偏好引发的重挂空档。
- **修复**：`src/builtin-features.js` 在 `ai-quota-guard` 的 `FEATURE_DEFS` 中声明唯一可热生效字段 `liveSettingFields = ['sessionPanelMode']`。`onlyLiveSettingFieldsChanged` 比较前后经默认值补全、脱敏的 `describe().settings` 有效视图，忽略该字段后仍完全一致才视为纯显示偏好更新；因此首次保存时被 `pruneStored` 清理的默认字段不会被误判为运行时变更。`mutateFeatureSettings` 对这类成功更新保留原守护实例，返回 `refreshRequired:false`、`remounted:null`；预算、提醒开关、模型等其它字段以及含运行时字段的混合改动仍走原事务提交、重挂与失败回滚路径。没有改额度客户端、预算、来源、调度、告警或凭据处理。
- **正式回归（先红后绿）**：`test/builtin-features.test.mjs` 新增真实管理器 + 真实额度守护 + 受控网络/凭据的集成用例：启用并授权后获得可信预算，依次更新为 detailed、compact、hidden 并 reset `sessionPanelMode`，断言每次都 `changed:true`、`refreshRequired:false`、`remounted:null`、同一守护实例、预算仍可用、受控请求及凭据读取次数不增加、display 随实时配置更新；随后更新 `yellowBufferCents:20000`，断言实际重挂为新实例。实现前 `0-AI-WorkSpace/tests/quota-config/panel-r9/hotfix-red/red.log` 为 18 通过 /1 失败（缺少修复时 detailed 的 `refreshRequired` 为 true）；实现后隔离日志 `panel-r9/hotfix-r1/green.log` 为 **19 passed / 0 failed**，退出码 0。
- **版本、构建与隔离全量**：根与 `dsh-plugin-manager` 包、安装/上游兼容断言、根与管理器 README、额度功能 README 同步至 **0.5.9**；新增本 A29 与额度验收 R9。额度客户端与生成品不变；重新运行构建脚本写入 681036 字符、`--check` 输出 up to date（11 factories），统一生成品仍为 714721 字节、sha256 `1c4ca5092334a8772f5a0b59d92798e3864439be6f5f5c0ea8effd5cb81f0c8d`。`dsh-plugin-manager/src/builtin-features.js` sha256 `fe0d9cf8b2f8ddefc56d2eabd92a89d39e760e37afaaa402dc368b65434fbfd0`，`test/builtin-features.test.mjs` sha256 `7c4eb6510dbfef86e0f1caf364d66416b3e4096a8c7cccc4ecfeedc4526ceb26`。`0-AI-WorkSpace/tests/quota-config/hotfix-r1/full-isolated-059/logs/summary.tsv` 为 45 条结果全部 rc=0（39 支正式测试、2 项语法检查、build `--check`、OpenSpec strict、cr-at-eol diff）；`root____test__builtin-features.log` 为 **19 passed /0 failed**，额度正式测试仍合计 179 项通过（bundle 48 等），root-install-shell/upstream-compat 各 4 项确认两包 0.5.9，全量无跳过/降级。根聚焦红绿运行曾由未重定向的 `builtin-features.test.mjs` 在旧 A04/tmp 新写 38 个临时目录，已按时间归因清理；最终全量经六变量与内存重定向仅在 `full-isolated-059/redirected-A04` 下工作。
- **独立复验**：verify3（task-21）只读复验结论 **PASS，无阻断**，报告 `0-AI-WorkSpace/tests/quota-config/verify-hotfix-r1/report.md`。独立探针 260/260：覆盖连续三态、单字段/all reset、默认字段裁剪、全部其它运行/显示字段单独变化及混合变更仍重挂、修订冲突/非法值/损坏 reload/并发写，响应与命名空间无凭据泄漏。独立隔离正式复跑 8/8 命令 rc0：builtin-features 19/0、config-migration 18/0、config-store 23、quota bundle 48/0/48、manager bundle 6 checks、root-install-shell 4、upstream-compat 4、build-check。独立报告指出根驱动未落 `driver.log`，根隔离结果以实际存在的 `logs/summary.tsv`（45条全0）及逐进程日志为证据；没有把终端回显当证据文件。
- **生效与边界**：真实浏览器交互与运行实例未由根重启；需要用户完整退出并重启 DSH 加载 0.5.9。此修复只消除显示偏好切换导致的宿主重挂等待，不改变 0.5.8 的安全空态、真实午夜同步等待或其它读取失败的提示；若额度源本身不可用，仍如实显示不可用并在恢复后更新。未提交、发布、归档，未修改真实凭据、数据源或宿主配置。

## A30 本地移除内置额度守护（0.6.0，2026-12-25）

- **范围与目标**：按用户要求只从本地 Git 仓库移除管理器内置的 `ai-quota-guard`，保留仓库根下未纳入 Git 的独立版目录，不读写真实 `~/.dsh/profiles/web`、不改真实授权或凭据、不提交不推送。A21–A29 是 0.5.x 的历史验收记录，不代表当前版本仍内置该功能。
- **移除内容**：删除 `dsh-plugin-manager/src/features/dsh-ai-quota-guard/` 的 20 个受跟踪文件（源码、测试、内部 README/ACCEPTANCE/package）；从 `builtin-features.js`、`config-schema.js`、`config-store.js` 删除额度功能注册、配置 schema 与专属桥接/热生效逻辑；`src/client.js` 由统一构建脚本重建为当前 10 个客户端工厂，`build --check` 通过。根与 `dsh-plugin-manager/package.json` 版本 **0.6.0**，描述与 bundle/install 断言从 11 项更新为 10 项。未改其它 9 个功能的实现或历史 OpenSpec 提案/`docs/` 归档。
- **旧状态兼容（先红后绿）**：旧 profile 的 v2 `features.json` 可能仍含 `ai-quota-guard` 开关。`config-migration.js` 增加仅含该已知退役 id 的 `RETIRED_FEATURE_SWITCH_IDS`：读到该 id 时忽略（不挂载、不导入、不改写旧文件），其它未知 id 仍以 `invalid-feature-state` 阻断迁移并保持零写入。开关值仍必须先通过布尔类型校验，畸形旧状态（含退役 id 值为字符串）照常阻断。恢复 HTTP 导入及 footer 后先跑出 16 passed / 1 failed 的红基线，修复后为 17 passed，再补畸形值负例后 `builtin-features.test.mjs` 为 **18 passed / 0 failed**。新增用例覆盖：旧开关存在时可启动、不挂载、不改写旧状态；下次成功切换按当前 10 项重写并丢弃退役键；未知开关与退役键非布尔值均零写入阻断。
- **文档**：根 `README.md`、`dsh-plugin-manager/README.md` 当前版本、功能数量、功能清单、配置与测试描述更新为 0.6.0 / 10 项，移除不再存在的额度专属使用指南与发布说明，并补充退役开关兼容与独立插件边界；本 A30 记录当前验收，历史 A21–A29 不改写。
- **最终自动化结果**：管理器 `test/*.test.mjs` 共 **11 支逐文件 rc0**（builtin-features 18 passed、config-migration 18 passed、bundle 6 bundle checks、config-client 22 checks，其余 root-install-shell/upstream-compat/config-store/entry-config/host-core/profile-anchor/yaml-engine 均通过）。保留的 9 个功能下共 **21 支**测试逐文件使用独立 HOME/USERPROFILE/DSH_HOME/TMP/TEMP/TMPDIR 重跑，**21/21 rc0**；其中 notify-hub `sensitive.test.mjs` 为 21 passed / 0 failed，日志保留 3 处因沙箱禁止 spawn 的跳过说明（凭据解析、覆盖顺序与占位符合并的其余路径通过，不当作真实外部进程验收）。`node dsh-plugin-manager/tools/build-builtin-client.mjs --check` 输出 `client.js is up to date (10 built-in feature clients)`，`git diff --check` 通过。临时日志只在被忽略的 `tmp/`。
- **边界与未验**：本轮是源码、生成物、文档与隔离自动化的本地移除；未启动或重启运行中的 DSH，未做真实 profile 启动迁移、浏览器目测或重新安装，生效需用户完整重启宿主。真实 profile 旧开关的行为由使用临时 profile 的正式测试验证，未改真实状态或额度独立版文件。删除与改写均未提交、未推送。

## A31 适配 DSH 0.4.0-rc.1 并放宽 DSH 版本上界（0.7.0，2026-12-28）

- **范围与基线**：按用户要求适配 DSH 0.4.0 并避免 DSH 每升一个版本就被判定不适配。基线为本地未提交的 A30 工作树；本轮只改 Git 管理的清单、管理器/内置功能客户端源、生成 bundle、测试与文档。仓库根下未纳入 Git 的独立额度守护 `dsh-ai-quota-guard-standalone/` 未改；未读写真实 profile、授权或凭据，未安装或重启真实 DSH，未提交、未推送。
- **版本策略与清单**：取证时 npm 的 0.4 系列为 `@deepseek-ai/dsh@0.4.0-rc.1`，没有稳定的 `0.4.0` 发布。根与 `dsh-plugin-manager` 版本均由 0.6.0 升至 **0.7.0**；10 个内置功能补丁版本递增为 `agent-preset-manager 0.1.2`、`composer-history-recall 0.1.2`、`composer-provider-label 0.1.3`、`esc-rewind 0.1.5`、`model-alpha-sort 0.1.2`、`notify-hub 0.3.2`、`session-time-bucket 0.1.2`、`session-title-regenerate 0.2.1`、`sidebar-footer-stack 0.2.2`、`terminal-font 0.1.2`。根包、管理器、10 个功能清单及对应 `@deepseek-ai/*` peerDependencies 的 `engines.dsh` 全部由 `^0.2.0-rc.1 || ^0.3.0-rc.2` 改为 **`>=0.2.0-rc.1`**，保留旧下界、不设上界。
- **范围实测**：DSH 0.4 的 `dsh-app-boot` 以 `semver.satisfies(runtimeVersion, range, { includePrerelease: true })` 判断 `engines.dsh`。用 0.4 随装的 semver 7.8.6 实测新范围：`0.2.0-rc.1`、`0.3.0-rc.4`、`0.4.0-rc.1`、`0.4.0`、`0.5.0-rc.1`、`0.10.0-alpha.1`、`2.0.0-beta.1` 均为 true；`0.1.9`、`0.2.0-rc.0`、`0.2.0-alpha.2` 均为 false。该门禁只决定是否因版本号拒载，不承诺未来 DSH API 永不变化。
- **DSH 0.4 兼容修复**：Cordis 4.3 将点分关联服务键规范化为冒号键（`remote:settings`、`remote:models`、`remote:commands`、`remote:session`）。会话标题重生成、提供商标记、终端字体、通知中心、回退重来、会话时间分组及管理器客户端模板现在均优先读取/注入冒号键，缺失再回退旧点分键；标题重生成与提供商标记延迟注入时先试冒号键再试旧键并防止双绑定；回退重来绑定设置保持幂等；通知中心总开关与只读设置经新键真实调用同一 settings controller。未被注入的服务仍不使用裸属性绕过依赖声明。
- **生成物**：用 `node dsh-plugin-manager/tools/build-builtin-client.mjs` 统一重建 `dsh-plugin-manager/src/client.js`（10 个内置功能客户端工厂）；最终 `--check` 退出码 0，输出 `client.js is up to date (10 built-in feature clients)`。
- **先红后绿的契约回归（仅冒号键）**：新增 7 组 0.4 严格夹具/断言：提供商标记仅通过 `remote:models`/`remote:session` 注入并取到显示名（全套 63/63 passed）；终端字体 `readRemoteSettings` 冒号键优先并可读取（23/23 assertions passed）；通知中心从组件点击总开关经仅冒号 `remote:settings` 写入 `{enabled:false}`（全套 32 checks passed, 1 skipped）；回退重来只允许一次 `remote:settings` 延迟注入即绑定设置并启用删除模式（全套 100/100 tests passed）；时间分组从仅冒号 `remote:settings` 载入折叠偏好且修订一致（20/20 assertions passed）；标题重生成用仅冒号 commands 执行 `/regenerate-title` 并由仅冒号 models/settings 取值（34/34 tests passed）；模板 `remote.settings` 代理在仅冒号时可用，外部命名空间更新原样转发到真实 controller（A07 config-client 全套 23 checks passed）。原有旧点分/回退回归保持通过。
- **最终自动化**：使用全新的隔离 `HOME`/`USERPROFILE`/`DSH_HOME`/`TMP`/`TEMP`/`TMPDIR` 逐文件运行并保留各日志。共 **33 条命令全部 rc0**：1 条构建 `--check`，11 支管理器测试，21 支内置功能测试。管理器关键结果：builtin-features 18 passed、bundle 6 checks、config-client 23、config-migration 18、config-store 20、entry-config 9、host-core PASS、profile-anchor 16、root-install-shell 4、upstream-compat 4、yaml-engine 9。功能侧修改涉及的提供商标记 63/63、终端字体 23/23、通知中心 bundle 32 通过/1 跳过、回退重来 100/100、会话时间分组 20/20、标题重生成 34/34 均通过；通知中心 host-core 61 checks 通过/4 跳过。跳过来自既有真实子进程用例被沙箱限制，不是通过。
- **真实 DSH 0.4 取证与边界**：临时安装 `@deepseek-ai/dsh@0.4.0-rc.1`（未改真实安装）后，其 CLI `--version` 返回 `0.4.0-rc.1`。用隔离 DSH_HOME 的 smoke profile 手工接通本仓链接后，真实 0.4 的 `--dump-config` 退出码 0，组合结果含唯一管理器行 `id: dsh-plugin-manager`，证明 0.4 的清单与配置解析接受 0.7.0 包。仅 base 组合的 `--profile smoke --help` 在 25 秒超时上限内未退出（`timeout` rc124），唯一输出为管理器源码发出的 `dsh-plugin-manager: HTTP routes not mounted: webServer service is not available`；说明宿主入口已执行到缺少 webServer 的诊断分支，但该探针未提供 Web 应用，不构成完整 Web 挂载验证。官方路径 `dsh plugin --profile smoke add <本仓>` 仍因 pnpm 写用户级 store 锁被沙箱拒绝（`ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK`，`C:\Users\chenjunhao04\AppData\Local\pnpm-store-operation-locks\all-stores.lock`，os error 5）而退出 1；上述链接只用于隔离运行时取证，不能称为 pnpm 真机安装成功。
- **未验与交付边界**：未在真实 DSH 0.4 Web 进程中验证全部内置功能的真实浏览器交互、真实会话/设置写入或桌面视觉；仅冒号行为以真实源码和生成 bundle 的受控服务桩证明契约，历史回退测试保留。未更新正在运行的 DSH 0.3.0-rc.4 或用户真实 profile；本轮改动为本地未提交状态。文档已同步当前版本 0.7.0、无上界声明、修复点与上述边界；A21–A30 保持历史记录。

## A32 会话行工作区移至行尾并按交互显示 dsh-ssh 分支（0.7.1，2026-12-28）

- **范围与基线**：按用户确认的方案，只调整 `dsh-session-time-bucket` 的会话行布局，不改官方 DSH、dsh-ssh 或第三方仓库。基线为该功能 `bundle.test.mjs` 20/20 与 `build-builtin-client.mjs --check` 通过；仓库已有 A30/A31 等未提交改动，本次不提交、不推送、不回滚，只新增本任务的源码/回归/生成物/清单/文档改动，不读写真实 profile、凭据或运行进程。
- **行尾与交互**：`src/client.js` 新增 `ROW_STATE_ATTR=data-dsh-time-bucket-ws-row`、唯一 `style#dsh-session-time-bucket-style` 与 `ensureRowStyle/removeRowStyle`。`ensureWsPrefix` 把插件自有 `span[data-dsh-time-bucket-ws]` 放到官方 `rowResting` 首位（标题 → `[工作区名]`/`[未分组]` → 时间 → 固定标记），清理自己旧位置的节点；不再把工作区名放标题前，不给标题加前缀或改写其间距。工作区名 `flex:0 1 auto; min-width:0` 并省略溢出，空白行不加标记/节点。样式在 `@media (hover:hover)` 用行标记把 dsh-ssh 分支行默认隐藏，在同行 `:hover`、菜单展开（`[class*="menuOpen"]`）或键盘模态 `:focus-within` 时恢复显示；官方原有规则在相同交互下让位行尾并显示 `…`/归档/固定操作。dsh-ssh 分支仍留在标题后原位，内部结构/文本/属性未被改写；官方与第三方节点不被移动。
- **重挂与清理**：`ensureWsPrefix` 重新确保自有节点为行尾首个子节点，MutationObserver 继续在官方行替换、第三方重插分支、搜索接管、会话成员变化时清理或恢复；clearEnhancements、unmapped、old-removed、reset 均去自有节点与行标记，退出/清空时移除作用域样式；只清早期版本遗留的 inline `title.marginLeft:0px`，不覆盖其他 inline 样式，不依赖 reset 钩子清 DOM。
- **先红后绿**：新增 `test/workspace-tail.browser.test.mjs`（38736 字节，sha256 `a77f28523b61798123d8de301489702a482f6bf09cdb1bf77997b7b7ad17b7f0`），在真实无头 Chromium 中加载统一生成客户端、真实插件 apply 与官方/dsh-ssh 相关 CSS/DOM 隔离夹具，经真实指针/键盘/菜单状态断言几何与显隐。旧生产实现第一断言 RED：`AssertionError [ERR_ASSERTION]: null !== "1"`；实现后 **9/9 browser checks passed**、rc0，覆盖默认顺序与分支隐藏、空白/长目录省略/无溢出、悬停让位与离开/换行恢复、键盘模态、菜单展开持续与关闭恢复、官方/第三方重挂和会话移除恢复、搜索接管与恢复、退出还原。夹具不是运行中的真实 DSH 窗口；测试需正常权限启动 Chromium（沙箱拦 mojo 命名管道），修夹具使用临时 HTTP origin 提供真实 localStorage，不改宿主。
- **实现与生成物**：功能客户端源码 54057 字节，sha256 `327fe26294947afeafdc454d1b2913f7d2d620793f416b60dec37138d4c48bfb`；用仓库脚本重建统一 `dsh-plugin-manager/src/client.js` 为 589600 字节、10 个内置功能客户端工厂，sha256 `bd49d39d5f56ae94e7117d7b8d8a49fb5aef687ca804f37af552ae8773761ed7`；`build-builtin-client.mjs --check` 输出 `client.js is up to date (10 built-in feature clients)`，`node --check` 通过。
- **版本与文档**：根与 `dsh-plugin-manager` 包和硬编码版本断言 0.7.0 → **0.7.1**；功能包 0.1.2 → **0.1.3**，描述更新为实际行尾增强；根/管理器 README 与功能 README、ACCEPTANCE 更新当前布局、交互、清理与开发验证，历史 A21–A31 不改写。
- **最终自动化**：2026-12-28 在 `0-AI-WorkSpace/tests/session-row-workspace-tail/full-isolated-071` 用六个全新隔离环境变量逐命令运行并保存日志；`logs/summary.tsv` 为 **33 条、33 条 rc0、0 非零**（build `--check`、管理器 11 支测试、其余内置功能 21 支测试）。管理器关键结果：bundle 6 checks、builtin-features 18 passed/0 failed、config-client 23、config-migration 18、config-store 20、entry-config 9、host-core PASS、profile-anchor 16、root-install-shell 4、upstream-compat 4、yaml-engine 9。功能侧时间分组 `bundle.test.mjs` **20/20**、标题重生成 34/34、通知中心 bundle 32 passed/1 skipped 与 host-core 61 passed/4 skipped（均因既有沙箱子进程限制，跳过不记为通过）、其余各测试 rc0；管理器和功能正式测试共 32 支全部退出 0。新增浏览器回归的绿灯为上述实际运行；另一次收尾重跑尝试在工具 200 秒执行预算内未落日志，不记为新验证结果，未改源码或生成物。
- **边界**：真实 DSH GUI/真实 web profile、完整主题外观与真实动态会话流未目视验收，运行中的 DSH 未安装或重启；真实应用体验继续按 `[B]` 项验收。`git diff --check` 通过，工作区保留原有未提交改动，本次改动未提交/未推送。
