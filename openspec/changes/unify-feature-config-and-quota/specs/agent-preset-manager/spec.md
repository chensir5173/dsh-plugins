## MODIFIED Requirements

### Requirement: 启用集合跨重启保持
系统 SHALL 在当前 profile 的配置中心保存启用集合，启动时重放。仅首次迁移可从旧共享状态导入，保留原件与预设库；不同 profile 后续互不覆盖。

#### Scenario: 重启后自动恢复
- **WHEN** 导入已有集合后在一个 profile 启用新预设并重启
- **THEN** 当前 profile 恢复原集合及新增项供新会话使用，另一个 profile 仍可独立导入原集合

#### Scenario: 首次安装不自动启用
- **WHEN** 没有新旧记录而磁盘已有预设
- **THEN** 所有预设停用，不自动声明

#### Scenario: 状态文件损坏
- **WHEN** 启用集合不可解析
- **THEN** 以空集继续启动，面板可打开并提示错误，不覆盖损坏文件

#### Scenario: 状态里有已消失的 id
- **WHEN** 两个预设库均无已记录的某个 id
- **THEN** 跳过该项且不阻断其他项，放回后按记录恢复
