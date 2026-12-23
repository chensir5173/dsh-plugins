# dsh-ai-quota-guard 客户端验收记录（A10）

范围：仅本功能客户端界面与配套测试/文档。写域：`src/client.js`、`test/bundle.test.mjs`、`README.md`、`ACCEPTANCE.md`；按第四次返工许可额外重建统一 `dsh-plugin-manager/src/client.js`。证据目录：首轮与第一次返工在 `0-AI-WorkSpace/tests/quota-config/A10/`，第二次返工在 `0-AI-WorkSpace/tests/quota-config/A10-r2/`，第三次定向返工在 `0-AI-WorkSpace/tests/quota-config/A10-r3/`，第四次定向返工在 `0-AI-WorkSpace/tests/quota-config/A15/`（均不覆盖旧日志）。

## 红灯先行

在 `src/client.js` 尚未创建时先落盘 `test/bundle.test.mjs` 并隔离运行：

- 日志：`0-AI-WorkSpace/tests/quota-config/A10/logs/red.log`
- 结果：退出码 1；`Error: A10 client source missing: ...\dsh-ai-quota-guard\src\client.js`（断言真实客户端文件存在，测试具备判别力）。

## 返工 R2：授权确认 UI 与并发收敛（先红后绿）

- 先在测试中补充 8 项回归（授权绑定冻结/409 显式重确认/撤销、授权在途离线与迟到回包、读取失败清状态、`ctx.slots.inject` 延迟注册、输入框 Hook 顺序、在途告警领取与 `alertsEnabled:false` 竞态、重叠轮询旧响应、手动刷新失败/中止），在实现前隔离运行得到红灯：
  - 日志：`0-AI-WorkSpace/tests/quota-config/A10/logs/red-auth.log`
  - 结果：退出码 1；`8 passed, 8 failed, 16 total`（旧 8 项保持通过，新 8 项失败）。
- 随后实现授权确认、`slots.inject` 注册、无条件 Hook、在途状态复核、轮询序号与刷新失败清理，隔离复跑：
  - 最终日志：`0-AI-WorkSpace/tests/quota-config/A10/logs/green.log`
  - 最终结果：退出码 0；`16 passed, 0 failed, 16 total`；无跳过用例；本轮隔离根 `0-AI-WorkSpace/tests/quota-config/A10/runs/run-wDpQ4I`。
  - 首版（R2 前）绿灯留档：`green-first-pass-8.log`（8 项）。

## 第二次返工（A10-r2）：快照接受次序、领取代次、授权忙状态与强制重读（先红后绿）

独立复验指出 5 个阻断缺陷（R2-1 旧轮询覆盖/复活、R2-2 关闭告警后旧领取重弹、R2-3 在途授权/撤销离线或状态失效后按钮永久禁用、R2-4 旧刷新无条件清除新刷新 busy、R2-5「重新读取并核对新摘要」只读缓存未强制 `GET /state`）。本轮先在正式测试中新增 8 项回归（套件由 16 项增至 24 项），实现前隔离运行留红灯，再最小实现并隔离复跑：

- 红灯日志：`0-AI-WorkSpace/tests/quota-config/A10-r2/logs/red.log`；退出码 1；`16 passed, 8 failed, 24 total`。8 项失败均为行为断言（非语法或夹具错误）：刷新结果被旧轮询覆盖为 70500、授权成功被旧轮询改回 unauthorized、关闭告警后旧领取仍使 claiming 为 true、离线恢复后撤销按钮仍禁用、状态读取失败恢复后按钮仍禁用、旧刷新迟到结束放行第三个刷新 POST、点击重读未发出 GET `/state`（两处均停在 gate）。
- 绿灯日志：`0-AI-WorkSpace/tests/quota-config/A10-r2/logs/green.log`；退出码 0；`24 passed, 0 failed, 24 total`；无跳过用例；隔离根 `0-AI-WorkSpace/tests/quota-config/A10-r2/runs/run-z6dHJh`（运行前六变量 HOME/USERPROFILE/DSH_HOME、TMP/TEMP/TMPDIR 均指向 `A10-r2/runner/{home,tmp}` 的 `cygpath -am` 绝对路径，`DSH_A10_RUNS_DIR` 指向 `A10-r2/runs`；`node --check src/client.js` 通过）。
- 本轮改动文件行数（隔离复跑后统计）：`src/client.js` 1134 行、`test/bundle.test.mjs` 1754 行、`README.md` 与 `ACCEPTANCE.md` 同步更新。

| 缺陷 | 根因 | 修法 | 回归用例（新增） |
| --- | --- | --- | --- |
| R2-1 快照乱序/复活 | 只有 poll/poll 序号；refresh、授权/撤销回包不推进屏障，接受状态无条件写 snapshot | 统一 `snapshotSeq` 屏障：轮询登记 `(generation, pollToken, seq)`，刷新登记 `refreshToken` 并推进屏障，强制重读登记新 `pollToken+seq`；任何成功接受/失败清空/离线/重置都推进屏障，仅全部身份与序号匹配才可落地；授权/撤销成功回包也经 `acceptHostState` 推屏障 | R2-1a（刷新成功后旧轮询不覆盖、刷新在途轮询不乱序、刷新失败清空后旧轮询不复活、后续正常轮询/刷新可用）、R2-1b（授权/撤销成功后旧轮询不覆盖） |
| R2-2 旧领取重弹 | 关闭告警只清 `alerts`，未作废已发 claim；迟到回包按 token 匹配仍落地 | `invalidateClaims()`：递增 `claimToken`、中止 `claimAbort`、复位 `claiming`；`acceptHostState` 在 `alertsEnabled:false`、不可信及轮询/刷新失败清空分支调用；领取落地前按当前 `claimToken`/代次/开关复核，旧 `finally` 仅按自己的 token 清理 | R2-2（true→false→true 旧回包不落地不弹窗、不误清新领取 busy、重开新领取弹一次） |
| R2-3 授权按钮永久禁用 | busy 存组件本地 state，离线/不可信时 `invalidateAuth` 无法复位组件，旧请求 AbortError/身份失效早退不清忙 | 忙状态改为由模块 `authPending{token,epoch,gen}` 派生（`authBusyNow/isCurrentAuthOp/endAuthOp`），`invalidateAuth` 清 pending 并递增 epoch，旧操作身份立即失效且其 `finally` 不能更新新操作；恢复可信后按钮可再次授权/撤销 | R2-3a（授权在途离线后新撤销可用、旧 finally 不清新 busy、迟到回包不恢复）、R2-3b（状态读取失败/不可信恢复后两按钮可用、迟到授权不重开） |
| R2-4 刷新身份误清 | `refreshNow` 的 `finally` 无条件置 `refreshing=false` | 每次刷新分配 `refreshToken`，仅当 `state.refreshToken===token` 时收尾清 `refreshAbort/refreshing`；离线/重置递增 token | R2-4（R1 在途→离线→恢复→R2 在途→R1 迟到结束，R3 保持 disabled 且不发 POST；R2 正常结束释放 busy） |
| R2-5 重读不真读 | 「重新读取并核对新摘要」只调 `openAuthorize` 读缓存 snapshot | 新增 `rereadStateForAuth()` 真正 `GET /state`（no-store + 插件头，推进 `pollToken/snapshotSeq`），在途期间按钮 busy 禁用；成功可信才用返回的新摘要重设确认框，仍需用户显式再次确认才提交一次；失败/不可信保留冻结摘要且禁用确认并显示错误；旧轮询被屏障拒绝 | R2-5（409 后后台变为 D2，点重读确实发出 GET、展示 D2、旧轮询不覆盖、确认只提交 D2 一次成功）、R2-5b（重读 GET 失败/不可信不换摘要且禁用确认，显式重试后读到新摘要再确认） |

已知未验/缺口与上文「未覆盖 / 缺口」相同：真实 DSH Web 集成/视觉、真实宿主进程与真实凭据账单、默认关闭注册与根生成品构建、仓库其他模块全量回归均不在本任务写域与验证范围内。独立探针、宿主代码与历史 A10 日志未改动。

## 第三次定向返工（A10-r3）：R2-D1 旧红领取作废与读时金额一致、R2-D2 授权重读失败 fail-closed（先红后绿）

独立复验（`0-AI-WorkSpace/tests/quota-config/verify3/a10-r2/A10-r2-report.md`）确认 R2-1..R2-5 修复后仍有两个阻断缺陷，按 lead 第三次定向返工指令先补正式行为用例（套件由 24 项增至 28 项），实现前隔离运行留红灯，再最小修复并隔离复跑：

- 红灯日志：`0-AI-WorkSpace/tests/quota-config/A10-r3/logs/red.log`；退出码 1；`24 passed, 4 failed, 28 total`。旧 24 项保持通过，新增 4 项均为行为断言失败（非语法/夹具错误）：R2-D1a 红 claim 挂起后接受 green 快照仍卡 `claiming=true`；R2-D1b green 快照后旧红告警仍残留 1 条；R2-D2a（HTTP 失败）与 R2-D2b（`trusted:false`）强制重读后旧红快照仍保留。红灯隔离根 `0-AI-WorkSpace/tests/quota-config/A10-r3/formal-runs/run-1xBrak`。
- 绿灯日志：`0-AI-WorkSpace/tests/quota-config/A10-r3/logs/green.log`；退出码 0；`28 passed, 0 failed, 28 total`；无跳过用例；隔离根 `0-AI-WorkSpace/tests/quota-config/A10-r3/runs/run-JDP8TZ`。每轮测试自身在运行根下新建唯一 `run-*` 并把 `HOME`/`USERPROFILE`/`DSH_HOME` 与 `TMP`/`TEMP`/`TMPDIR` 指向其中 `home`/`tmp`；调用前另用六变量将进程环境指向 `A10-r3/{home,tmp}`，`DSH_A10_RUNS_DIR` 指向 `A10-r3/runs`；`node --check src/client.js` 通过。
- 本轮改动文件行数（隔离复跑后统计）：`src/client.js` 1198 行、`test/bundle.test.mjs` 1975 行、`README.md` 90 行、`ACCEPTANCE.md` 同步更新。

| 缺陷 | 根因 | 修法 | 回归用例（新增） |
| --- | --- | --- | --- |
| R2-D1 旧红领取/弹窗在恢复 green 后复活 | `validAlert` 只校验 `validateBudget` 非空与 `alert.level==='red'`，未按当前失败预算重判 RED 与金额；接受新快照只在 `alertsEnabled:false` 时作废 claim，红→绿/金额变化不作废在途 claim；overlay 直接使用回包里的 `alert.gapCents/freeCents/label` | `validAlert` 要求当前可信快照的对应来源已授权、`budget.level==='red'` 且 `gapCents>0`，并核对回包 `gapCents/freeCents`（及非空币种）与当前预算完全一致；`acceptHostState` 的成功接受分支过滤已有 `alerts` 与 overlay 渲染共用同一校验；overlay 渲染改用当前来源标签与当前 `budget` 字段；新增红色集合签名 `claimSignature`（当天 + 各已授权红源的 id/gap/free/currency），领取时记录，接受新快照签名变化即 `invalidateClaims()`（递增 `claimToken`、中止并复位 `claiming/claimSignature`），旧领取的迟到成功/finally 因 token 不匹配不能落库/弹窗/清新领取 busy；新红状态可正常发起新领取 | R2-D1a（红 claim 挂起→green 快照作废旧 claim、旧回包释放后无告警且不卡 busy→切新红挂起新 claim→旧 finally 不清新 busy→新 claim 只落地与当前预算 22.22 一致的告警）、R2-D1b（已显示旧红 43.21 在 green 快照后清除、金额不符 99.99 被拒、新红 15.00 替换旧告警） |
| R2-D2 强制重读失败/不可信未清旧显示 | `rereadStateForAuth` 的 HTTP 非 2xx、异常与 `untrusted` 分支直接返回错误，未清 `snapshot/alerts`、未推进 `snapshotSeq`、未作废在途 claim；确认框渲染以 `snapshotTrusted` 为条件，快照不可信时冻结确认随之消失 | 新增 `failRereadClosed(code)`：非 2xx/`untrusted`/网络/中止（非过期）分支清空 `snapshot`/`alerts`/定时器、推进 `snapshotSeq`、`invalidateClaims()`、记录 `error` 并 emit；不调用 `invalidateAuth()`、不递增 `authEpoch`，冻结确认 `authConfirm` 保留；确认框 `activeConf` 只要求 `authConfirm` 存在且 `authConfirm.epoch===state.authEpoch`（离线和重置仍由既有 `invalidateAuth` 递增 epoch 关闭确认框），与 `snapshotTrusted` 解耦；授权行仍仅由可信快照渲染，`needsReconfirm` 保持确认禁用与错误说明；显式重读取得可信状态后恢复显示与可用确认，迟到旧 poll/claim 被屏障与 token 拒绝 | R2-D2a（两源红显示+overlay+409 冻结框→重读遇真实 handler 的 HTTP 失败→快照/告警/侧栏/overlay 清空、旧金额与授权行消失、冻结摘要 D0 与错误 `[state-failed]` 保留、确认禁用、重读可点、未多提交授权→显式重读成功得 D2 并恢复显示→旧 poll/旧 claim 迟到不覆写不弹旧红）、R2-D2b（同样流程，重读返回 HTTP 200 但 `trusted:false`，错误 `[untrusted]`，恢复与迟到回包断言同 a） |

本轮只修改本功能四个写域文件，未改宿主、独立探针、其他功能与生成品，未提交。

## 第四次定向返工（A15 / task-15）：触零红档、按源安全恢复清除 dismissed 与可见性领取（先红后绿）

按 lead 第四次定向返工指令处理三项阻断：触零 `0/0` 红档被客户端当缺口 `<= 0` 丢弃；`dismissed` 跨可信恢复永久抑制同额重入；只有可见文档才可领取告警。先在正式测试中新增 8 项回归（套件由 28 项增至 36 项；假运行时/真实宿主两轨并行），实现前隔离运行留红灯，再最小修改客户端并隔离复跑：

- 红灯日志：`0-AI-WorkSpace/tests/quota-config/A15/logs/red.log`；退出码 1；`28 passed, 8 failed, 36 total`。旧 28 项全部保持通过，新增 8 项均为行为断言失败（非语法/夹具错误）：R4-1 等待可信 `0/0` 红告警超时；R4-2 独立可信安全恢复后同额重入未弹（`expected 1 but got 0`）；R4-3a `hidden`/未声明可见性下仍发出 claim POST（`expected 0 but got 2`）；R4-3b 未注册 `visibilitychange` 监听；R4-3c 初始可见轮询重复 claim（`expected 1 but got 2`）；R4-REAL-1、R4-REAL-2 隐藏窗口 B 发出 claim（期望 0 实际 1）；R4-REAL-3 真实 `0/0` 红档首次告警超时。红灯隔离根见日志尾部记录；调试中间日志 `try1.log`/`try2.log` 仅为过程记录，不作验收依据。
- 绿灯日志：`0-AI-WorkSpace/tests/quota-config/A15/logs/green.log`；退出码 0；`36 passed, 0 failed, 36 total`；无跳过用例（`^ok - ` 计数 36，`^FAIL` 计数 0）；隔离根 `0-AI-WorkSpace/tests/quota-config/A15/runs/run-O7epAJ`。运行前用 `cygpath -am` 把进程 `HOME`/`USERPROFILE`/`DSH_HOME` 与 `TMP`/`TEMP`/`TMPDIR` 分别指向 `A15/runner-final/home`、`A15/runner-final/tmp`，`DSH_A10_RUNS_DIR` 指向 `A15/runs`；测试自身再在运行根下 `mkdtempSync` 唯一 `run-*` 并覆盖六个变量。`node --check` 对功能 `src/client.js` 与 `test/bundle.test.mjs` 通过。
- 真实链路探针：`0-AI-WorkSpace/tests/quota-config/A15/probe-real-world.mjs`（独立运行退出码 0，用隔离 `probe-runs` 目录）证明测试夹具使用的生产模块数值：balance 19100→green free 10100 trustworthy；19000→yellow free 10000；9000→red free 0/gap 0 usable/trustworthy/stale false，真实 alertStore.claim 返回 `gapCents:0,freeCents:0,reason:'entered'` 并写 `alertedOn:'2026-03-18'`；同日 7500→red free -1500/gap 1500 但 claim 空且 `alertedOn` 保持；次日 +24h 且 6500→red free -1500/gap 1500、`reason:'next-day'`、`alertedOn:'2026-03-19'`。
- 本轮功能文件：`src/client.js` 1277 行（sha256 `baaafb7be5f847169b79c20920855aa972ad648ef6f05c2519387341aa6a97f5`）、`test/bundle.test.mjs` 2767 行（sha256 `3919aa9a416ef227538e6947ebd13289b3bfde0c6943276296def717879a1022`）；统一生成品 `dsh-plugin-manager/src/client.js` 已用 `node dsh-plugin-manager/tools/build-builtin-client.mjs` 重建（621371 chars，11 feature clients，sha256 `cc2f7a47cef8f4a4bb9fcc33ff711e87a3fad82a5a16dd1f2da90cf807531506`），`--check` 通过且 `node --check` 通过。

| 阻断 | 根因 | 修法 | 回归用例（新增） |
| --- | --- | --- | --- |
| 阻断1 `0/0` 触零红档漏报 | `redAlertSignature` 与 `validAlert` 都要求 `gapCents > 0`，真实预算在余额恰等于安全线时给出 `freeCents:0,gapCents:0` 合法红档，被客户端直接丢弃；同区间重复 poll 也会反复 POST claim | 新增 `isConsistentRedBudget`：`level==='red'` 且 `gapCents` 有限 `>=0`、`freeCents` 有限 `<=0`、`gapCents === -freeCents`；`validAlert` 以该关系校验当前预算并要求回包 `gapCents`/`freeCents` 精确相等及币种非空且严格相等；`redAlertSignature` 只纳入已授权、关系合法、币种非空的红源（0/0 合法；无不一致风险签名为空）；读取仍 `validateBudget` 校验可信/时效/金额有限；`acceptHostState` 签名变化时清除已领取去重标记 | R4-1（直接 0/0 领取并显示 0.00；旧 red1500→新 0/0 挂起新领取后旧迟到回包不落地/不清新 busy；六种不一致 gap/free、非零回包匹配 0/0、错币种、未知来源、未授权均拒；未授权夹具不发 claim）；R4-REAL-1（真实 computeBudget + 真实 alertStore 磁盘/锁 + 真实宿主 HTTP + 两个真实客户端窗口驱动 101→100→0→同日 -15→次日重入，0/0 仅可见窗口领取一次、落盘 alertedOn、隐藏窗口全程零 claim、次日 next-day 仅弹一次） |
| 阻断2 dismissed 跨恢复永久抑制 | `dismissAlert` 只按 alertKey 记入 `state.dismissed`，仅跨日或 reset 清空；同一天安全恢复后同额重入仍被同名 key 永久过滤 | `acceptHostState` 接受可信快照后，只用 `validEntries(host,getNow())`（要求 authorized、usable、trustworthy、stale!==true、双时效有效、today/period 一致）中 `level` 为 green/yellow 的来源，按 `source.id + '\\|'` 前缀清除该源的 dismissed 条目，不跨源；unknown/过期/离线/online 未恢复/读取失败/撤权/非可信 lookalike 均不清；旧已显示告警仍用 `validAlert` 复核 | R4-2（两源 red 领取后全部 dismiss→同区间重复 host alerts 仍抑制；untrusted、green 但 trustworthy:false、yellow 但 stale/trustworthy:false、未授权、过期 16min、offline/online、状态读取失败、撤权均不清除；acme 单独可信 green 安全恢复只清 acme dismissed，重入仅 acme 弹；beta 随后可信 yellow 恢复后两源均可重弹）；R4-REAL-3（真实红 0/0 首弹→真实关闭按钮→同区间 silent→offline/online 不清→真实 yellow 安全恢复清 dismissed 与 alertStore→同日同额 red 再次 entered 仅 A 窗弹一次，B 窗变为 visible 后只发一次 claim 但 host 已消费不重复弹） |
| 阻断3 后台标签页仍领取 | 无 `visibilitychange` 监听，`doClaim` 只查 host/alertsEnabled/claiming；隐藏页也能 POST `/alerts/claim` 并抢走宿主当天告警 | 新增 `isDocumentVisible()`（仅 `document.visibilityState === 'visible'` 精确为真）；`doClaim` 在 host/开关检查后若不可见直接返回；`bindVisibility`/`unbindVisibility` 幂等绑定/解绑 `visibilitychange`，仅变为 visible 且 monitor 在线时重新 `pollState()`；隐藏不递增代次、不清 snapshot/alerts/dismissed、不中止在途可见领取；`startMonitor/stopMonitor/reset` 生命周期收尾；`claimedSignature` 记录当前红区间已成功发起的领取并在签名变化/失败/空响应时复位，使 hidden→visible 与同区间重复轮询至多领取一次 | R4-3a（初始 `hidden`/未声明可见性后台多轮 poll 仍刷新快照但零 claim POST/零 host claim/零弹窗，listener 恰 1；变 visible 恰一次领取并弹窗）；R4-3b（可见在途 claim 变 hidden 不新增/不 abort/仍 busy，回 visible 重新 GET 但不重复 POST，迟到回包只落地一次）；R4-3c（可见初始仅一次 claim；hidden 后台 poll 不领取；同区间 visible→hidden→visible 不重复领取/弹窗；隐藏不当作恢复、不清 dismissed；startMonitor 幂等单监听，stopMonitor/reset 解绑且不再响应）；R4-REAL-2（真实宿主下先建隐藏 B 轮询不消耗 alertedOn，visible A 才领取并弹唯一一次；B 后台再 poll 不领取；B 显式 visible 后 claim 一次但 host 已消费不弹；A 同区间切换不重复 claim） |

夹具说明：旧用例 `claim in flight cannot reintroduce alerts after alertsEnabled turns false` 与 R2-D2 原先依赖“每次 /state poll 都会重新 POST /alerts/claim”来挂起一个在途领取；本轮按 lead 要求增加同风险区间去重后，这两处改为先进入新的红色风险区间（健康态切入 red1500；R2-D2 以新 gap 4322 触发新领取）再挂起旧 claim，相关中间显示断言调整为 43.22 并保留“失败后无旧金额/迟到旧回包不复活”的断言，未删减语义；其余旧 28 项断言全部保持。未改宿主、预算/告警模块、其他功能或版本文件，未提交。

## 首版实现后绿灯（历史留档）

隔离方式：每轮在 `0-AI-WorkSpace/tests/quota-config/A10/runs/` 新建唯一目录，锁定并导出 `HOME`、`USERPROFILE`、`DSH_HOME`、`TMP`、`TEMP`、`TMPDIR` 六个变量后逐文件运行 `node test/bundle.test.mjs`。测试自身使用假 React/窗口/`fetch` 与真实宿主 HTTP 处理器、真实 `createConfigStore` 的内存配送，不读写真实 profile，不访问网络、凭据、私有名称，不修改生成品。

- 首版日志：`0-AI-WorkSpace/tests/quota-config/A10/logs/green-first-pass-8.log`
- 首版结果：退出码 0；`8 passed, 0 failed, 8 total`；无跳过用例。
- 首版隔离根：`0-AI-WorkSpace/tests/quota-config/A10/runs/run-GBJ6Bc`
- 调试过程日志 `run1.log`/`run2.log` 仅为中间记录，不作为验收依据。

## 验收对照

| 验收点 | 覆盖用例 |
| --- | --- |
| 注册默认关闭由管理器负责；客户端注册 4 个槽位、导出 `apply`/`inject`、金额换算与解析；源码不调用会话/模型/发送接口 | 用例 1（registration、纯函数、静态审计） |
| 离开信任网络/无源/未知/未授权/双时效过期/未来时间均不显示数值、不占位、不触发刷新、不写配置文件；双时效为「快照时间」与「计算时间」分别对照 `staleAfterMs`，不重算金额 | 用例 2（freshness double gate） |
| 侧栏与匹配 provider 的输入框复用同一快照；`display.sidebar` 与 `display.composer` 独立；provider 精确匹配（含 `next` 缺失回退 `lastUsed`、无匹配不占位）；已弹出预警在数据过期后读时重判并隐藏 | 用例 3（dual display）与用例 6 末尾的过期隐藏断言 |
| 设置页展示来源与修订、8 个字段；元→分精确解析、两位小数校验；个人上限留空→`null`；仅提交变更字段；首写 `expectedRevision: 'empty'`、二次写用新修订；落盘并脱敏；恢复默认 | 用例 4（settings page） |
| 409 冲突保留草稿/基线且不自动重试、不覆盖外部写入；显式「重新载入」采用最新基线；无效输入不发请求 | 用例 5（settings conflict） |
| 红色预警弹窗解释组成（来源、缺口、可自由支配、预算、安全线、当日保底）并声明仅提醒不影响发送/任务/模型；关闭只本地移除、无宿主请求；双显示隐藏仍领取并弹窗；旧日/失败领取不弹；过期隐藏 | 用例 6（alerts） |
| `offline` 中止在途 `/state` 与 `/alerts/claim`、清数值与弹窗；迟到状态/告警不恢复、不弹窗；`online` 或恢复可信后必须重新 `/state` 才显示新值；`untrusted` 清显示、停止轮询、拒绝手动刷新与触发 | 用例 7（offline/untrusted） |
| 侧栏刷新按钮只发 `POST /refresh { reason: 'manual' }`（带插件头），按宿主返回的新状态更新数值，不触达 session/model 端点 | 用例 8（side refresh button） |
| 授权确认冻结绑定摘要：后台同 id 重扫摘要变化不替换已打开的确认；确认只提交一次冻结摘要；409 `binding-mismatch` 不自动重试/不自动用新摘要；显式「重新读取并核对新摘要」后再次确认成功、撤销清显示 | 用例 9（authorization binding） |
| 授权请求在途时离线：中止请求、清授权列表/确认框/显示；迟到成功回包不恢复；回到在线并重新同步后才显示 | 用例 10（authorization in-flight） |
| 状态读取失败/untrusted 清旧显示、旧授权行与待确认对话框；恢复可信状态重新同步后显示恢复且旧确认框不复活 | 用例 11（state read failure） |
| 四个槽位全部经 `ctx.slots.inject` 延迟注册；槽位未声明时零注册，逐个声明后四槽齐全且各注入一次 | 用例 12（slot registration） |
| 输入框卡在宿主缺失/`display.composer:false`/恢复显示间切换时每轮 Hook 数量与调用顺序一致，`useProjection` 无条件调用 | 用例 13（composer hooks） |
| 在途 `/alerts/claim` 期间状态/刷新把 `alertsEnabled` 变为 `false` 并清空告警后，迟到领取结果不落库、不弹窗 | 用例 14（claim in flight） |
| 重叠 `/state` 轮询只有最新一次响应可写快照，旧响应不覆盖新值 | 用例 15（overlapping polls） |
| 手动 `/refresh` 失败/中止清旧显示；请求带 signal，离线时被中止，迟到响应不恢复 | 用例 16（refresh failure/abort） |

## 未覆盖 / 缺口

1. **真实 DSH Web 集成与视觉**：仅在内存假 React 渲染运行时验证组件树、属性、回调与状态流转；真实外壳中的槽位锚定、布局/样式、键盘可达性与真实浏览器渲染未在本任务内验证，属于后续集成/真机验收。
2. **真实宿主全链路**：A15 的真实链路测试在进程内使用真实 `createQuotaGuard`、真实预算计算、真实 `alerts.js` 磁盘/锁与真实 `createHttpHandler`，但上游 HTTP 响应、凭据、时钟与浏览器外壳仍为隔离夹具；未启动真实 DSH 桌面/Web 进程、未访问真实网络或读取真实 profile/凭据/额度来源。真实浏览器标签页可见性切换、真实 DSH Web 外壳槽位锚定/像素样式与真实凭据账单仍归集成/真机验收。
3. **默认关闭注册与生命周期**：功能在内置清单中的默认禁用注册由 A11/管理器负责，`builtin-features.js` 等宿主注册未改；按 task-15 许可已用仓库构建脚本重建统一 `dsh-plugin-manager/src/client.js` 并通过 `--check`，未手改生成品。
4. **其他回归**：本任务只运行本功能测试，未运行仓库全量测试套件（写域限制与其他波次并行）。

## R5 界面重做（0.5.4，2026-12-22）

用户批准后的定向界面改造：原设置页只有裸 DOM 与 `data-quota-*` 属性，没有样式表，原生表单控件在真实 DSH 外壳中错位挤压。保持全部预算/授权/告警行为与契约，只重写视图结构与样式：

- `src/client.js` 内新增自包含 `QUOTA_STYLES`、`ensureQuotaStyles()`、`removeQuotaStyles()`；样式 id `dsh-ai-quota-guard-styles`，选择器限定 `.dshq`，使用 DSH `--dsw-*` 亮/暗语义令牌及兼容色回退。`startMonitor/stopMonitor` 负责注入、原地复用与清理；包含 `focus-visible` 环、560/430px 响应式与 `prefers-reduced-motion`。最小字号与派生状态文字色在无头 Chromium 对比检查中校正。
- 设置页：概览区域 `data-quota-overview` / `data-quota-overview-state` 展示当前状态与各可信来源的有效预算进度条（`role="progressbar"`、`aria-valuemin/max/now/text`）；绿色显示可自由支配金额，黄色/红色按原宿主预算状态与金额显示，红色主数字为当前缺口；不重算金额、不把休眠/未配置/未授权伪装成有数值。规则分「预算规则」「显示与提醒」「数据源授权」，操作条右对齐，弹窗带遮罩层与遮罩关闭。进度为宿主返回 `effectiveRemainingCents/monthlyBudgetCents` 的展示比例，并非真实消费趋势图。
- `QuotaSidebar` 增加同源进度条并保留刷新按钮与双时间；`QuotaComposer` 为紧凑两行摘要并保留无条件 `useProjection`；`QuotaAlertOverlay` 改为右上角告警卡并保留 `role="dialog"` / `aria-modal="true"`、组成与不拦截说明、关闭按钮。全部旧 `data-quota-field/action/auth-*/overview/source/revision/notice/error` 与行为不变。
- 正式测试从 36 增至 39：R5 stylesheet 生命周期/令牌、R5 overview 绿/红/空数据、R5 surfaces 四槽样式壳与契约共存。`0-AI-WorkSpace/tests/quota-config/ui-r7/run2` 的 `bundle-ui-green.log` 为 **39 passed / 0 failed / 39 total** rc0，无跳过。首轮 `run1` 为 37/2（测试断言使用 JSON 序列化含循环引用的假 DOM、及把 `trusted:false` 被 fail-closed 清空后的 loading 误当 untrusted），均修正夹具/期望后通过，不涉及产品放宽。新 UI 测试为行为保护回归，并非声称 TDD 产品红灯。
- 视觉/无障碍：`make-preview.mjs` 从真实 `QUOTA_STYLES` 提取 CSS，以虚构样例和 DSH 实际亮/暗令牌值生成 9 个静态页面；`check_design` 覆盖 9 页 × 390×844、627×485、1000×900 三种视口。初轮 102 项（主要小字及部分状态/tertiary 对比度）已通过统一最小字号、状态色与主文字混合派生可读文字色修完，复检为 0 问题；亮/暗设置、侧栏、摘要、提醒和授权模态均无溢出/重叠。
- 重建生成品 `dsh-plugin-manager/src/client.js`：693404 字节、11 factories、sha256 `677519dc40d7a43eec8ccbd662a1a4f3574d0b1946ca2ca84fade7c61024c895`；`build-builtin-client.mjs --check` 与 `node --check` rc0。根 `0-AI-WorkSpace/tests/quota-config/ui-r7/full-isolated` 六变量隔离+只读内存重定向的 `driver.log`：**44/44 进程 rc0**（39 支正式测试 + 语法/构建校验/OpenSpec strict/差异检查）。
- 验证边界：无头预览是提取真实 CSS 的静态 DOM（虚构数据、模拟主题属性），不是本机真实 DSH 进程内的挂载截图或真实用户数据渲染；真实 DSH Web 外壳像素集成、浏览器标签切换、真实凭据/账单/受控网络仍属真机/外部提供者验收。生效需用户完整退出并重启 DSH，更新本身不改真实 profile、凭据或数据源。

## R6 接入状态修复与 CodeMaker 真实月度额度（0.5.5 初版；0.5.6 混合来源修复，2026-12-22）

用户已配置预算偏好，但真实额度页仍一直显示「正在读取额度」。这是两层问题：客户端把宿主正常的 HTTP 200 休眠/未配置响应（`ok:false`，`phase` 为 `sleeping` 或 `unconfigured`）误当请求失败并清空状态；同时运行时尚未装入读取 CodeMaker 的适配器。本版完成前端状态修复与官方数据接入，不放宽可信金额判定。

- **客户端状态分层**：`src/client.js` 增加受限 `state.health` 投影，只接受正常不可用状态、安全原因/缺口和非可信标记，不接受金额、来源详情或透传错误原文；保留 `snapshot` 仅来自可信 active 响应的约束，并清除旧快照、提醒、授权与待领取状态。HTTP/网络/非法 JSON 仍为错误态。概览按缺少服务、受控网络、凭据、数据源或暂不可用给出原因和仅 GET 的重读/重试；正常不可用按 5 分钟重试且不领取告警。该修复只改展示与请求状态，不改变宿主预算、提醒去重或不阻断策略。
- **客户端回归**：`test/bundle.test.mjs` 增加 R6 四项（正常休眠不清为失败、真实失败与正常休眠区分、安全原因文案、仅 GET 重试）；修复前红测失败，`0-AI-WorkSpace/tests/quota-config/A16/logs/green.log` 最终 **43 passed / 0 failed / 43 total**，无跳过，旧 39 项保护仍通过。正式源码 sha256 `9d16aa8c3ae5c52acce78ddd5d209c4540d6eee1451945e0b8bf294db15b5fde`，测试 sha256 `dce85102227703c4d810887601af0e534a28bbbf8f992dc2ceffb8473c108690`；重建的统一 `dsh-plugin-manager/src/client.js` 哈希为 `a2a0b971812bddbc37e668b4157a8860703ea5b4c184685bd75c00a25a560a6b`。
- **CodeMaker 内置适配器**：`src/builtin-adapter.js` 仅接受 `adapter:'codemaker-hub'` 的受限声明并绑定 `adapter`/`hubBinary`；用 `execFile` 固定参数调用本机官方 hub-auth-helper，短期令牌只在内存中用于固定官方 HTTPS 月度额度与当日成本接口。请求有响应大小、超时、禁止重定向与严格数值校验，不打印令牌、不记录原始响应或用户字段。月度接口返回总额、已用、剩余、账期和观测时刻；当日接口返回按模型汇总的金额与同步时刻。无当日记录、空同步时间或非法金额会拒收，不把缺失当成零消耗。两路组合的 `asOf` 取较旧观测时刻，模型行共用该时间；内置适配器窗口为 **75 分钟**（日费用官方小时级汇总），普通来源仍为 15 分钟，均继续要求非未来、账期匹配、受授权/可信/日历校准及读时校验。
- **后端回归与真实联调**：新增 `test/codemaker-hub.test.mjs` **5/5** 通过；第五项覆盖内置适配器与普通 HTTPS 来源并存时的逐源传输、普通来源信任断开/恢复不影响适配器，以及 16 分钟时点的 75/15 分钟独立窗口检查。预算 22、告警 12、宿主 36、来源 38、传输 9 等原保护由全量隔离复跑覆盖。官方只读探针与真实 `createConfigStore` + `createQuotaGuard` 联调成功：真实 web profile 的用户授权来源通过正式绑定，守护 `active/trusted`、预算 `complete/calibrated/usable/trustworthy`、`stale:false`、绿色且无 issues；当日模型成本能识别两档 Flash。写入公开的 2026 中国大陆节假日/调休日历后可信；未校准日历时保持不可信，不显示假绿。真实配置、备份与脱敏探针证据位于仓库外 `0-AI-WorkSpace/tests/quota-config/real-integration/`，本仓库未包含真实路径、账户数据或令牌。
- **混合来源修复与最终验收（0.5.6）**：独立首轮复验 R8-D1 暴露内置适配器存在时全局覆盖普通来源传输/信任/窗口的问题；修复后红测 `0-AI-WorkSpace/tests/quota-config/codemaker-r8/fix-mixed-red/test.log` 为 4 通过/1 失败，绿测 `fix-mixed-r1/logs/codemaker-hub.log` 为 5/5。`src/sources.js`/`refresh.js`/`index.js` 改为逐来源选择传输、可信检查、挂起与新鲜度窗口；普通来源绝不携带内置 adapter 字段、不会使用 CodeMaker 通道或 helper，普通缺少宿主传输/信号时只关闭自己，CodeMaker 的失败/断信也不停掉普通来源。最终根六变量隔离 `0-AI-WorkSpace/tests/quota-config/final-r8/full-isolated-056/driver.log` 为 45/45 进程 rc0，额度合计 174 项全通过（alerts 12、budget 22、bundle 43、calendar 9、codemaker-hub 5、host 36、sources 38、transport 9），无跳过/降级；真实 0.5.6 只读联调日志 `final-r8/smoke-real-056.log` 显示 active/trusted、green、usable/trustworthy 且 stale=false。独立 verify3 终审 PASS（报告 `0-AI-WorkSpace/tests/quota-config/verify-codemaker-r8/r2/report.md`）：正式复跑额度 174 项与管理器 bundle 6/root-install-shell 4/upstream-compat 4 全通过、15 项基线哈希一致；adapted mixed-sources 11/11、独立 `independence-r2` 41/41。非阻断观察为顶层 `capabilities` 的混合汇总语义（已在 README 说明）及信任恢复时最多多 1–2 次只读刷新；不改变安全、窗口或功能结论。
- **验证边界**：75 分钟窗口与取较旧 `asOf` 只说明日费用存在官方小时级延迟，不承诺实时；超过窗口、未知模型成本或不可用状态时前端不得展示为可信。开发期验证覆盖正式自动化、官方接口实测及真实守护进程内联调；0.5.6 需用户完整退出重启后加载（初版为 0.5.5），最终真实 DSH Web 外壳的视觉与交互由用户确认。通用来源的宿主受控网络与通用凭据写入仍属独立外部前置。

## R7 会话面板额度卡三态（0.5.7，2026-12-22）

用户要求把原左侧额度卡放到右侧会话面板下方，提供详细/简略/隐藏，并让旧侧栏卡不再与其他动作并排；确认选择为「移走，只保留会话面板」「默认简略」。本版只改显示位置、显示形态与相应配置，预算计算、可信校验、刷新、告警与且仅提醒不拦截的业务语义不变。

- **注册与布局**：`src/client.js` 不再注册 `sidebar.footer.action`，改注册 `conversation.session.panel.section`（`ai-quota-guard`，`order: 400`，`label` 返回「额度守护」），由会话面板宿主提供分区标题、折叠和排序。该分区独立于其他侧栏动作；旧侧栏卡及其样式不再渲染。
- **三态**：`sessionPanelMode` 持久化为 `compact`（默认）/`detailed`/`hidden`，旧 `showSidebar` 字段仅兼容读取。简略按可信有效来源显示名称、可自由支配金额和剩余比例；详细使用原额度卡的完整信任/新鲜度校验、进度条语义属性、安全线、账单/查询时间、刷新按钮，并在红档同时给出可自由支配负数；无来源或预算不可信时不显示假数据。隐藏时返回空，宿主隐藏整个分区；可在分区工具栏的简略/详细/隐藏按钮切换，也可从设置页恢复。
- **写入与故障**：分区内按钮先 `GET /__dsh-plugin-manager/feature-settings?id=ai-quota-guard` 取得最新修订，再提交只含 `sessionPanelMode` 的 `update`；成功后重新读取宿主投影。读取或写入失败保持当前模式并显示固定安全错误，不乐观切态，不自动重试，不覆盖其他窗口写入。
- **回归**：`test/bundle.test.mjs` **46 passed / 0 failed / 46 total**。新增 R7-1（默认简略、详细进度与 ARIA、隐藏为空、旧宿主 display 回退）、R7-2（三态按修订保存、隐藏不挂载、设置页恢复）、R7-3（写失败保态与安全错误、不重试）。首跑 43/3 的两项失败为夹具问题（改变假宿主后未重新读状态、按钮选择器不唯一）；另发现详细红档没有展示可自由支配负数，已补齐展示，未放宽金额/可信校验。`host.test.mjs` 36/36、`config-store.test.mjs` 23 项通过，覆盖 `display.panelMode` 与默认配置。
- **全量与产物**：根 `0-AI-WorkSpace/tests/quota-config/panel-r9/full-isolated-057/driver.log`：**45/45 rc0**，无跳过/降级；额度测试合计 **177** 项（alerts 12、budget 22、bundle 46、calendar 9、codemaker-hub 5、host 36、sources 38、transport 9）。统一生成品 `dsh-plugin-manager/src/client.js` 711130 字节、11 factories、sha256 `7b81a48140ba9418df5750370271c2440b91a7fcad1881fc1cba9f1c5b8608e1`；本功能源码 sha256 `dae2f2fae1e21955fe8381433b394fe2dd52c25c5d51f1a8559a40fbe8506d40`；测试 sha256 `031030fe3a2f031c0774707290efd1b6fdaaf5dbe7a70bd756fbb24352171a98`；`--check` 通过。
- **边界**：验证使用真实客户端源码、真实设置/额度 HTTP handler、内存假 React/假文档与模拟时钟，不代表真实 Chromium 视觉、键盘走查或真实 DSH 外壳中的排序/拖拽；未动真实 profile，未提交/发布/归档。需完整重启 DSH 后由用户在真实会话面板确认位置、三态与隐藏恢复。
- **独立复验（task-19，verify3）**：**PASS，无阻断缺陷**，报告 `0-AI-WorkSpace/tests/quota-config/verify-panel-r9/report.md`。独立隔离复跑本功能及额度相关 177 项正式测试全过、零跳过/降级，管理器 `config-store` 23 项、`bundle` 6 项、`root-install-shell` 4 项、`upstream-compat` 4 项与 `--check` 均 rc0，基线哈希未变。自写独立探针 86/86 rc0，覆盖仅注册新会话面板分区、真实宿主投影、默认简略/详细/隐藏、红档 0/0、三态按钮 save 先 GET 后 POST 的修订与 409/500 保态、设置页恢复、混合来源过滤与陈旧/未授权/不可信数据 fail-closed；隐藏后监控与领取预警仍由正式用例覆盖并通过。非阻断观察：旧版验收对照表保留历史侧栏表述；旧宿主 display 回退存在兼容取舍；未做真实 Chromium/DSH GUI 的视觉、键盘与折叠拖拽验收。

## R8 会话面板持久空态与午夜费用未同步修复（0.5.8，2026-12-23）

- **问题**：简略模式在点击后消失。真实配置备份包含切换前设置，更新后只保存非默认的 `guaranteeModels`，表明 `compact`（与默认 true 的显示和提醒项）经 schema 默认值规范化被裁剪，保存成功并触发重挂。宿主重新挂载的启动阶段可能先投影 `active/trusted` 但 `sources=[]` 或预算尚未生成；午夜后官方日费用当日记录还可能 `synced_at:null`，适配器严格返回 `invalid-response` 并暂清预算。旧组件在 `validEntries` 为空时整卡返回 null。
- **实现**：`src/client.js` 的监控快照新增记忆性 `panelMode`，只从当前宿主结构合法的 `display.panelMode`（旧 `display.sidebar` 兼容）更新。首次未知仍为 null；取得合法模式后，即使重挂尚无 host、快照不可用或预算未通过校验，`QuotaSessionPanel` 仍保留分区外壳、三态工具栏与不含数字的安全提示。简略/详细分别保留原密度和详细态刷新入口；`hidden` 在离线、休眠、读取失败期间仍不渲染、不闪回，须从设置页恢复。安全提示区分离线、休眠/未接入原因、读取失败、等待授权及 `invalid-response`（CodeMaker 今日费用可能尚未同步，恢复后自动显示）；其它错误不显示原始文本。未修改授权、告警、监控、预算或适配器。
- **先红后绿**：正式 `test/bundle.test.mjs` 从 46 增至 **48 passed / 0 failed / 48 total**。新增 R8-1（重挂空 sources、`invalid-response` 无预算、未授权时的持久安全壳）和 R8-2（正常简略→休眠→恢复→HTTP 错误→明确隐藏跨错不闪回→详细不可用仍可刷新）。产品修改前 `0-AI-WorkSpace/tests/quota-config/panel-r9/bundle-persistence-red.log` 为 46/2，新增用例因找不到 `session-panel` 失败；初版修复后 36/12，旧用例仍假定空态整卡 null，统一替换为 `unavailablePanel` 不变量断言（安全壳存在、不可用标记、无进度/来源/金额、无数字、三态按钮仍在；明确 hidden 仍为 null），保留所有安全语义；最终 `bundle-persistence-green-b.log` 48/0，无跳过/降级。
- **构建/版本**：两包版本升 0.5.8；统一生成品 681036 chars / **714721 bytes** / 13957 行 / 11 factories，sha256 `1c4ca5092334a8772f5a0b59d92798e3864439be6f5f5c0ea8effd5cb81f0c8d`，`--check` 与语法检查 rc0。额度客户端源码 2184 行 sha256 `46b380ffd6fc2e5927d61aecc585ff2fd251b7c34da19168199dd4b9fc3eb31f`；正式测试 3333 行 sha256 `550d59a86a9a0843d95562f58e0b310c00a0bdd586e85db05437fd8d241032cb`。
- **隔离回归**：`0-AI-WorkSpace/tests/quota-config/panel-r9/full-isolated-058/logs/summary.tsv` 共 46 行（表头 + 45 条结果），全量 **45/45 退出码 0**（40 支正式测试 + 2 项语法检查 + build `--check` + OpenSpec strict + cr-at-eol diff）；原始 stdout 汇总未保留为 driver.log，以 summary.tsv、逐进程日志和独立重跑为准。额度测试合计 **179** 项通过（alerts12、budget22、bundle48、calendar9、codemaker-hub5、host36、sources38、transport9）；真实适配器原有午夜未同步负例仍拒绝整次刷新，不放宽为虚构当日 0 消费。未新增真实网络或真实凭据访问。
- **独立复验（task-20，verify3）**：**PASS，无阻断缺陷**，报告 `0-AI-WorkSpace/tests/quota-config/verify-panel-r9/r3/report.md`。本轮独立隔离正式复跑额度 179 项及管理器相关 23/6/4/4 项均 rc0，无跳过/降级；8 项基线哈希一致，生成品 `--check` rc0。独立探针最终 **281/281 rc0**：183 项覆盖重挂空 sources、invalid-response、未授权、陈旧/过期/不可信/脱敏、休眠/HTTP500 等失效态的安全壳与控件，三态按钮可达、零金额/进度/告警；P7/P8 覆盖一致宿主持久 hidden 跨离线/health/error 不闪回、首次未知仍 null、权威改 compact 仅安全壳、权威回 hidden 再 null、恢复显示、监控与告警领取未放宽。初版严格探针 276/279 的失败仅来自“持久化仍 compact、单次非可信响应手工改 compact”的不一致夹具，独立定级非阻断观察：`rememberPanelMode` 对任何结构合法 display 都更新记忆；真实宿主各阶段都投影持久化设置，不一致时也仅显示无数字的安全壳，无旧金额/告警或告警领取泄漏。
- **未验/边界**：未改真实 profile、授权、凭据或运行实例；需完整重启加载 0.5.8。空态、三态保存和错误切换用真实客户端/宿主 HTTP 逻辑配合假 React、假文档、受控时钟验证，不代表真实 Chromium 或生产 UI 已验证；用户重启后的真实界面恢复由用户确认。未提交/发布/归档。

## R9 显示方式原地热生效（0.5.9，2026-12-23）

- **问题**：0.5.8 修复了切换「简略」后分区消失，但用户切到简略时立即看到「额度数据暂不可用」，而上一刻详细态仍有数据。根因不在额度源或显示数据：面板三态按钮走管理器配置更新，旧管理器对任意变更都重挂整个额度功能；重挂后的新守护实例异步刷新，即时轮询读到短暂无预算状态。0.5.8 的持久壳让此空档可见，却仍需等待下一次刷新恢复。
- **修复归属**：本次没有修改 `src/client.js` 或 `test/bundle.test.mjs`。管理器 `dsh-plugin-manager/src/builtin-features.js` 将 `sessionPanelMode` 声明为 `ai-quota-guard` 唯一热生效字段：除该字段外有效配置完全不变时原地更新，不卸载、不重建守护、不重置预算和定时器；响应 `changed:true`、`refreshRequired:false`、`remounted:null`。客户端原按钮保存后 `pollState()` 会立即从同一守护读到新的 `display.panelMode` 和仍可信的预算，无需等待后台重新取数。其它预算/提醒/模型字段或混合更新仍正常重挂；事务失败、修订冲突和默认值裁剪语义未改。
- **测试与全量**：管理器新增真实集成红绿测试（19/0；修复前 18/1），覆盖 detailed/compact/hidden 与 reset 的同实例、同预算、零额外受控请求/凭据读取，以及修改 `yellowBufferCents` 仍重挂。根六变量隔离 `0-AI-WorkSpace/tests/quota-config/hotfix-r1/full-isolated-059/logs/summary.tsv`：45/45 rc0，额度正式测试仍为 **179** 项（bundle 48、codemaker-hub 5、host 36、sources 38、budget 22、alerts 12、calendar 9、transport 9），无跳过/降级；版本断言与生成品 `--check` 通过。生成品与 0.5.8 字节一致（714721 字节、11 factories、sha256 `1c4ca5092334a8772f5a0b59d92798e3864439be6f5f5c0ea8effd5cb81f0c8d`）；`dsh-plugin-manager/src/builtin-features.js` sha256 `fe0d9cf8b2f8ddefc56d2eabd92a89d39e760e37afaaa402dc368b65434fbfd0`。
- **独立复验**：verify3（task-21）PASS，无阻断；报告 `0-AI-WorkSpace/tests/quota-config/verify-hotfix-r1/report.md`。独立探针 260/260（W1 热切换/reset 67、W2 默认裁剪不误判 57、W3 其它字段或混合改动仍重挂 64、W4 失败/修订/并发 71、ALL 1）；真实管理器 + 真实配置存储 + 真实守护 + 受控网络/凭据验证，正式复跑 builtin-features 19/0、quota bundle 48/0/48 等 8 项命令全 rc0。独立报告未验真实浏览器即时性或真实 profile/网络，且指出根隔离证据没有 `driver.log`；根结果以实际存在的 `logs/summary.tsv` 及逐进程日志为证。
- **边界**：以上是真实管理器/守护与受控网络的隔离集成验证及静态源码核对，未重启真实 DSH、未做真实 Chromium 点击验收。用户完整退出并重启后，切换简略/详细/隐藏只改变显示；如遇真实数据源同步中、离线、授权失效或刷新失败，仍显示安全不可用壳且不展示旧金额。未提交、发布、归档，未改真实配置或凭据。
