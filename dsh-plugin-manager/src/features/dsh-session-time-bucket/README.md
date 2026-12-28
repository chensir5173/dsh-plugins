# dsh-session-time-bucket

给 DSH Web GUI **侧栏会话列表**的“单列表 + 最近更新”视图加时间桶分组：今天 / 昨天 / 前7天 / 前30天 / 更早（按会话**最近更新时间**、本地自然日分桶）。每行默认由标题、行尾工作区名、相对时间组成；工作区名紧挨相对时间，不再占标题前缀。

采用**跟随核心视图 + 就地增强**的架构：插件读取核心持久化的视图状态（localStorage `dsh.workspace.view.v5`），仅在核心处于 **单列表(flat) + 最近更新(updated)** 时增量注入**自有节点**，不重绘、不替换、不移动官方或 dsh-ssh 的节点：

- 会话行保持核心原生渲染：状态点、悬停提示卡、行尾 `…` 菜单、归档/固定按钮、点行打开和拖拽均为核心行为。
- 组头：每桶首行上方插入插件自有组头，沿用官方项目行的 34px 高度、三角 slot 与 6px 间距。
- 工作区名：插件自有 `span[data-dsh-time-bucket-ws]` 插在官方行尾槽 `rowResting` 的首位（其结构为 `span.time.timestamp`、trailing slot、固定标记）；`[工作区名]` / `[未分组]` 因此位于标题与时间之间。空白新会话及未找到官方行尾槽的行不加此节点。
- 行显隐：插件给自己的标记行加作用域样式；`dsh-ssh` 的分支行仍由第三方原样插入在标题之后。桌面默认隐藏分支行，悬停、键盘导航聚焦或行菜单展开时按官方交互显示分支与行操作，离开后恢复行尾工作区名与时间。
- React 安全性：插件只操作它自己创建的节点、自有行标记与自有样式；行顺序变化时用 MutationObserver 重锚组头并恢复自己的节点。

纯客户端内置功能，随 `dsh-plugin-manager` 构建。不注册宿主端点、不新增模型工具；数据来自核心 `sessions` / `workspaces` 客户端服务（用于分桶、工作区名与行身份匹配）。

## 行为

| 情况 | 表现 |
| --- | --- |
| 核心处于 单列表+最近更新 | 自动激活：核心行保持原样渲染，只在其间插入组头、在官方行尾槽插入工作区名，并加行标记与作用域样式 |
| 时间桶组头 | 出现在每桶首行上方：今天/昨天/前7天/前30天/更早（**空桶不出现**）；chevron（▾/▸）+ 数量；点击折叠（隐藏该桶全部行）/展开，折叠态持久化 |
| 桶内顺序 | **严格按最近更新，最新在前**。核心“最近更新”本身是活动提升+持久化账号顺序（只提升 updatedAt 增长的会话、手动拖拽会被钉住），会出现旧会话排在新会话前面；插件把官方行按 桶序+updatedAt 重排，退出时还原核心顺序 |
| 新建会话 | 核心“+新会话”会**复用工作区里仍为空白（从未发过消息）的旧会话**并保留其旧 updatedAt——若不处理，跨天后该行会滑进 昨天/前7天。插件把**当前正在编辑的空白新会话**（blank && current，列表里唯一可见的空白行）按“现在”分桶：始终落在 今天 且桶内最新；一旦发消息 updatedAt 变真实时间，自然留在 今天 |
| 默认行尾（桌面） | 标题与状态点保持官方位置；标题右侧依次是插件 `[工作区名]`/`[未分组]`（12px、20px 行高、tertiary 色）、官方相对时间和固定标记。工作区名位于标题之后、时间之前，不是标题前缀；长工作区名在行尾收缩并省略，不挤出时间；相对时间由官方排版保持完整显示。空白新会话保留核心的 rest 布局，不注入工作区名 |
| 悬停 / 键盘聚焦 / 菜单展开 | 在 `@media (hover:hover)` 桌面交互下，鼠标进入、键盘导航模态聚焦或该行菜单展开时，官方现有样式隐藏行尾工作区名与时间并显示 `…`/归档/固定操作；插件仅通过自有标记与样式在同状态显示被默认隐藏的 dsh-ssh 分支行。鼠标离开且菜单关闭、焦点移走、切到其他行或菜单收起后恢复标题 → 工作区名 → 时间；菜单展开期间即使指针移出不残留分支或操作按钮 |
| dsh-ssh 与 DOM 重挂 | 不改 dsh-ssh 的分支行内部结构、文本、属性或位置；它仍插在标题后。第三方重插分支行或官方替换未映射行时，插件按当前会话重新加标记、恢复自有组头/工作区名；不依赖某个缓存节点永久存在 |
| 行身份匹配 | 渲染顺序 == 核心 recency 顺序，按**核心实际渲染的文案**逐行匹配：空白新会话 = 本地化「新会话」、**无标题会话 = 本地化「未命名」**（core 0.2.0-rc.2 起）、其余 = 会话标题（重复文案按序映射）；匹配失败的行不注入、保持原样 |
| 点某一行 | 核心原生 `onOpen`（插件不接管） |
| 切回 按工作区 / 手动排序 | 自动退出：移除全部注入节点，核心列表原样保留 |
| 进入搜索 | 自动退出（搜索树接管列表区域），退出搜索后若仍在 单列表+最近更新 则自动恢复 |
| 窄栏（rail） | 不激活 |
| 刷新 | 折叠态记住；核心视图状态由核心自己持久化，恢复后自动跟随 |

## 设计约束与取舍

- **不重绘、不复制官方行**：行的状态点、hover 卡、行菜单、归档/固定、拖拽由核心组件提供，dsh-ssh 分支由第三方组件提供。插件新增的是组头、官方行尾槽内的自有 `span`、自有行标记与一份作用域样式；不重排官方/第三方节点，也不改其文案或事件。标题原有布局和间距保留，不靠挤压标题前缀实现行尾目录。
- **React 调和安全性**：React 用 key 调和 `list` 子节点、只读写它自己 fiber 里记录的节点；插入其间的组头对 diff 不可见。核心按更新顺序重排行时，MutationObserver（childList/characterData，关闭 attributes 防自触发）即时重锚组头；所有写操作先比较后写，保证幂等不死循环。**真实 DOM 中每行外层包着一个 hover-card 锚点 span（如 `_root_1b2ny_3`），行不是树的直接子节点**——行探测用 `[role=treeitem]` 后代查询，组头/折叠锚定到该 wrapper 上（已用无头 Chrome 对真实 GUI 验证）。
- **行重排是安全的**：React 只在它自己的 vdom 顺序变化时才搬动节点，从不校验 DOM 实际顺序——插件把官方 wrapper 按 桶序+updatedAt 重排后布局稳定；核心自身发生移动（提升/拖拽）时 MutationObserver 在微任务里立即恢复桶序（绘制前完成，无闪烁）。行拖拽进行中（dragstart→dragend）暂停重排，避免干扰拖放。
- **行匹配用核心的文案，不是快照的 `displayTitle`**：core 0.2.0-rc.2 对**无标题会话**渲染本地化「未命名」（`displayTitle(node,t): node.title || t('session.untitled')`），而会话快照的 `displayTitle` 仍回落工作区目录名——两者不一致时该行永远匹配不上、注入缺失。插件按「blank→新会话 / 无 title→未命名 / 否则→标题」取候选文案，并把**未映射行当作 gap 而不是边界**：同一时间桶不会因为一行读不到标题就裂成两个同名组头。
- **视图状态读取不靠 DOM**：核心把 `{groupBy, orderBy, …}` 整值 JSON 同步持久化到 `dsh.workspace.view.v5`，插件 1s 观察器读它判定激活；搜索态/rail 由 DOM 特征判断。
- **退出零残留**：退出、切到搜索接管或管理器重建行时，移除组头、自有工作区名、自有行标记与作用域样式，并展开折叠行；早期版本留下的 inline `title.marginLeft: 0px` 才清掉，核心或第三方的其它内联样式、节点顺序与 React 列表保持原样。搜索结束时若条件仍满足则重新增强。
- 列表数据不爬 DOM：会话元数据由 sessions/workspaces 服务快照推导；任何异常 try/catch 兜底。
- 无 React：纯 DOM + `--dsw-*` 令牌；文案跟随 locale（zh/en）。

## 安装 / 启停

本功能内置在 `dsh-plugin-manager` 安装单元中，不独立安装、不是独立 bundle，不使用 `sub-plugins/`，也不会写单独的 Cordis 激活行。安装并启用管理器后，在 **设置 → 本地插件** 打开会话时间分组；开关状态由 profile 的 `.plugin-manager/features.json` 管理。停用只关闭该功能，不删除源码和文档。

## 开发 / 验证

修改客户端源码后必须重建管理器的统一生成物：

```bash
node dsh-plugin-manager/tools/build-builtin-client.mjs
node dsh-plugin-manager/tools/build-builtin-client.mjs --check
node --check dsh-plugin-manager/src/features/dsh-session-time-bucket/src/client.js
node dsh-plugin-manager/src/features/dsh-session-time-bucket/test/bundle.test.mjs             # 原有逻辑/契约回归
DSH_TEST_BROWSER_REQUIRED=1 node dsh-plugin-manager/src/features/dsh-session-time-bucket/test/workspace-tail.browser.test.mjs  # 隔离 Chromium 浏览器回归
```

浏览器回归自动发现本机 Chromium/Chrome/Edge（也可用 `DSH_TEST_BROWSER` 或 `CHROME_PATH` 指定）；设置 `DSH_TEST_BROWSER_REQUIRED=1` 时找不到浏览器会失败，否则明确打印 SKIP。它用临时 HTTP origin 与临时 Chrome profile 加载真实生成客户端、使用隔离的官方与 dsh-ssh DOM/CSS 夹具，不打开或读写真实 profile、不访问外部网络。若沙箱阻止 Chromium 创建 mojo 命名管道，请在正常宿主机终端或 CI 运行；这是运行环境限制，不应通过放宽实现断言掩盖。

人工真机走查与自动化覆盖边界见 [ACCEPTANCE.md](ACCEPTANCE.md)。
