# dsh-plugin-manager

DSH 0.3.0-rc.2 / 0.2.x 本地插件管理器，内置 10 个可开关功能。**一个 bundle、一条激活行、一个 profile 依赖**。

## 架构

- 宿主入口 `src/index.js`：HTTP `/__dsh-plugin-manager/*`、诊断、生命周期；`src/builtin-features.js`：功能注册表、每 profile 状态、旧模型迁移、`ctx.plugin()` 内部挂载/卸载。
- 客户端 `src/client.js` 由 `tools/build-builtin-client.mjs` 从 `src/client.template.js` + `src/features/*/src/client.js` 生成。只有管理器注册到 DSH client module loader；功能客户端作为内部工厂嵌入并在启用时挂到管理器的「本地插件」设置页。
- 功能源码与测试在 `src/features/dsh-*/`；不再有 `sub-plugins/`，不写 profile `devDependencies` 或子插件激活行。

## 状态与接口

- 状态文件：`<profile>/.plugin-manager/features.json`（`features[id] = { enabled, config }`）；重启自动挂载已启用功能。
- `GET /__dsh-plugin-manager/features` 列出功能与运行状态；`POST /__dsh-plugin-manager/set-feature-enabled {id, enabled}` 单功能实时挂载/卸载；`POST /__dsh-plugin-manager/set-features-enabled {ids, enabled}` 批量开启/关闭（状态一次持久化，按列表顺序挂载/卸载，未知 id 忽略，失败按功能隔离）。
- 内置功能面板支持逐项勾选、**全选 / 取消全选**（显示已选 n / 总数），以及按当前方向只处理可变更项的 **批量开启 (n) / 批量关闭 (n)**；批量完成后清空选择并提示刷新页面。
- `GET/POST /__dsh-plugin-manager/feature-settings` 为内置功能客户端提供原 `remote.settings.describe/update/replace` 等价的内部配置桥；配置更新后在启用状态下重挂该功能。
- 旧模型升级：首次启动读取旧 `cordis.patch.yml` 中受管功能行（含 `disabled`、`config`）导入状态，删除旧功能行、旧 `devDependencies` 键与链接点，并留 `*.bak-*` 备份；其它插件行/官方 MCP 行与依赖不动。

## 测试

```bash
node dsh-plugin-manager/test/builtin-features.test.mjs
node dsh-plugin-manager/test/bundle.test.mjs
node dsh-plugin-manager/test/entry-config.test.mjs
node dsh-plugin-manager/test/yaml-engine.test.mjs
node dsh-plugin-manager/test/root-install-shell.test.mjs
node dsh-plugin-manager/tools/build-builtin-client.mjs --check
# 各内置功能：node dsh-plugin-manager/src/features/<dir>/test/*.test.mjs
```
