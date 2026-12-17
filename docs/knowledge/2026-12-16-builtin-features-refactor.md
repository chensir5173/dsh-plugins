# dsh-plugin-manager 0.4.0：子插件收编为内置功能（2026-12-16）

## 结论

- 仓库不再有 `sub-plugins/` 与独立子插件安装单元。10 个活跃功能整体迁入 `dsh-plugin-manager/src/features/dsh-*`，保留各自 `src/test/README/ACCEPTANCE/package.json` 作为内部模块资料，但 package.json 不声明 `dsh.bundle`、无自带 patch。
- profile 只有 `dsh-plugin-manager` 一条 bundle/依赖/激活行；功能开关存 `<profile>/.plugin-manager/features.json`：`features[id]={enabled,config}`。

## 实现要点

- **宿主控制器** `src/builtin-features.js`：`ctx.plugin({...mod,name:def.dir}, cfg)` 内部挂载功能 fiber，停用时 `await fiber.dispose()`；每功能 try/catch 隔离并记录 active/error；配置经功能自身 `Config(raw)` 归一化后传入。HTTP API：`GET /__dsh-plugin-manager/features`、`POST /set-feature-enabled`、`GET/POST /feature-settings`。
- **旧模型迁移**：首次无 `features.json` 时读 profile patch 中 10 个旧 id 的 insert/override 行（enabled/disabled 与 config 合并），写入 features.json；随后删除旧功能行（保留其它行）、删除旧 `dsh-*` 依赖键（保留其它依赖）、只删 symlink 形式的旧 node_modules 链接，并写 `*.bak-*` 备份。旧快照链接失效时 DSH 仍可启动，新管理器会在启动时完成迁移；真机实测旧 live profile 迁移后 10 功能仍全启用并挂载，patch 归 `[]`，devDependencies 仅剩/清空管理相关旧键。
- **配置桥**：内置功能客户端仍调用 `remote.settings.describe/update/replace`；嵌入时给每个功能包一层 ctx proxy，把自有命名空间（短 id 与 `dsh-<id>`）的 describe/update/replace 转到管理器 `/feature-settings`，写后持久化；启用中的功能配置变化会 dispose+remount 使宿主读到新 config；其它命名空间透传真实 remote.settings。
- **单客户端 bundle**：`src/client.js` 由 `tools/build-builtin-client.mjs` 生成：取 `src/client.template.js`，把每个功能的 `window.__ModuleLoader__.load({id,factory})` 源体提取为 `__BUILTIN_FEATURE_FACTORIES__[id]` 嵌入管理器 factory；文件只保留一个 `window.__ModuleLoader__.load`（id `dsh-plugin-manager`）。`apply()` 注册 `settings.section` id `local-plugins`（order 16，自声明子槽 `settings.localPlugins.tab`）和首 tab `plugins`（新 `BuiltinFeaturesPanel`）。随后 fetch `/features`，对 enabled 的每个功能 `factory(require).apply(wrapCtx(ctx,id))`。开关切换后界面需刷新（面板提示）。
- **版本**：根与内层 package 0.3.30→0.4.0；构建脚本生成产物已入库，`--check` 防漂移。

## 验证

- 新/保留管理器测试全部 exit 0：`builtin-features` 5、`bundle` 4、`root-install-shell` 4、`upstream-compat` 4、`entry-config`、`host-core`、`profile-anchor`、`yaml-engine` 9。旧 batch-remove-all / debounce / retired-sweep / uninstall / 旧 bundle/upstream 测试已随旧模型移除/替换。
- 10 个内置功能的原测试迁到 `src/features/.../test` 后全部通过（esc-rewind 99/99、provider-label 62/62、notify-hub 25+65+10 等）。
- **隔离新 profile 真机**：`DSH_HOME=0-AI-WorkSpace/tests/upgrade-dsh-0-3-0-rc2/live-v2-home` 安装 0.4.0；`dsh web` 启动，`/features` 初始 10 项全 disabled；逐个 POST 启用 10/10 active/error=null；重启后 `builtinFeatures.mounted` 10 项、failed={}。探测 `/__dsh-agent-presets/state`、`/__notify-hub/status`、`/__esc-rewind/status` 返回 200，`/__dsh-model-alpha-sort/status` 返回 403 forbidden-plugin-header（路由已挂、符合其自带头校验）。
- **真实无头 Chrome**：打开隔离实例 → 设置 → 本地插件，页面出现导航/功能面板与功能 tab（Agent 预设、通知中心、重新生成标题、终端字体）；`dsh-sidebar-footer-stack` 样式元素与 `dsh-terminal-font` 标记已注入 DOM；无 JS 异常。
- **旧 profile 迁移真机**：`live-home` 旧 patch 10 行旧子插件行 + devDependencies 10 键 → 新管理器启动后迁移为 features.json，10 项 enabled/active，patch=[]，devDependencies={}。旧行解析失败日志出现但未阻止启动与迁移。
- **官方卸载真机**：隔离 v2 profile 执行 `dsh plugin --profile web remove dsh-plugin-manager` → 依赖清空、bundles 仅官方 base/web-app、patch `[]`、node_modules 链接不存在；随后 `dsh web` 正常启动且 stderr 无错。`/.plugin-manager/features.json` 仅作为普通用户设置数据保留，不是可加载插件。

## 已知边界

- 管理器源码仍保留部分旧 0.3.x 兼容/迁移代码与工具函数（host-core），但运行时不再使用子插件激活模型。
- 开关切换仅保证宿主即时挂载/卸载；嵌入式客户端界面通过页面刷新同步（面板提示）。
- 内置功能配置读写走管理器桥而非 DSH 原生条目设置表单；原先依赖 `remote.settings` 的 5 个功能已通过桥接保持其自有设置页可用。
