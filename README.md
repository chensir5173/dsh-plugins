# dsh-plugins

DSH 0.3.0-rc.2 本地插件管理器。现在**只安装一个插件 `dsh-plugin-manager`**：以前分散在 `sub-plugins/` 的 10 个功能全部内置在管理器源码里（`dsh-plugin-manager/src/features/`），由管理器自己的「本地插件」设置页开关。

## 安装

```bash
dsh plugin --profile web add git+https://github.com/Chen5173/dsh-plugins.git
# 本地开发：dsh plugin --profile web add <仓库根>
```

重启 `dsh web` → 设置 → 本地插件。首次启动若检测到旧版模型（profile 中有旧子插件激活行 / `devDependencies` 键），会把它们迁移为 `.plugin-manager/features.json` 功能开关并清理掉旧行、旧依赖键与旧链接；官方 MCP 等其它插件的行与依赖保持原样。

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

内置功能面板支持逐项开关，也支持勾选 + 全选/取消全选后批量开启/关闭（批量按钮上的数字是该方向真正会变更的项数）。开关只写入当前 profile 的 `/.plugin-manager/features.json`，不再修改 profile `cordis.patch.yml` 或 `package.json`。卸载 `dsh-plugin-manager` 时全部内置功能、客户端界面与激活行一并移除，不再有残留子插件。

## 维护

功能客户端仍各自维护源码：`dsh-plugin-manager/src/features/<dir>/src/client.js`。修改后运行：

```bash
node dsh-plugin-manager/tools/build-builtin-client.mjs
node dsh-plugin-manager/test/bundle.test.mjs
```

`src/client.js` 是生成产物（单 bundle 内嵌 10 个功能客户端工厂），请勿手改；模板在 `src/client.template.js`。宿主/界面详细说明见 [dsh-plugin-manager/README.md](dsh-plugin-manager/README.md)。
