# dsh-plugins — Agent 指引

DSH 插件仓库。0.4.0 起只有 `dsh-plugin-manager` 一个安装单元，10 个功能内置在 `dsh-plugin-manager/src/features/dsh-*`（保留原 `src/`、`test/`、`README.md`、`ACCEPTANCE.md`、`package.json` 作为内部模块元数据，但它们**不是**可独立安装的 bundle，不声明 `dsh.bundle`、不放 `cordis.patch.yml`）。

## 开发 / 验证

- 改功能客户端源码后必须重新生成单 bundle：`node dsh-plugin-manager/tools/build-builtin-client.mjs`；`node dsh-plugin-manager/tools/build-builtin-client.mjs --check` 必须通过。
- `src/client.js`、`dsh-plugin-manager/src/features/` 下的文件是功能实现；不要恢复 `sub-plugins/` 目录或 profile 子插件链接/devDependencies 模型。
- 版本：改管理器/功能/模板/构建脚本后，同步递增根 `package.json` 与 `dsh-plugin-manager/package.json` 的 `version`（当前 0.4.0）。
- 功能开关状态在 profile 的 `.plugin-manager/features.json`；不要把开关写成 `cordis.patch.yml` 激活行。
- 旧模型迁移逻辑在 `dsh-plugin-manager/src/builtin-features.js`；必须保持官方插件行/依赖零改动、写前备份、幂等。

```bash
node dsh-plugin-manager/tools/build-builtin-client.mjs --check
for f in dsh-plugin-manager/test/*.test.mjs; do node "$f" || exit 1; done
for f in dsh-plugin-manager/src/features/*/test/*.test.mjs; do node "$f" || exit 1; done
```

- 测试用临时目录/临时 `DSH_HOME`，绝不读写真实 `~/.dsh/profiles/web`；真实真机冒烟用隔离 profile。
- 知识库索引：`docs/knowledge/README.md`。
