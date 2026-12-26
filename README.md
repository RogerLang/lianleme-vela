# 练了么 Vela 手环端

这是「练了么」的 Xiaomi Vela 手环客户端，当前目标设备为 Xiaomi Smart Band 9 Pro（M2401B1）。

## 当前基线

当前版本为 **0.4.13**（versionCode 26）。最近完成 Xiaomi Smart Band 9 Pro 真机验收的版本为 **0.4.5**（versionCode 18）。0.4.13 仍需真机验收。

```text
versionName 0.4.13
versionCode 26
package io.github.rogerlang.lianleme
minPlatformVersion 1200
```

0.4.13 精简手环与手机之间的通信。手环保留本地休息倒计时、震动、RIR 和训练进度补发，取消由手机代发的息屏休息提醒和计划回执的二次确认。手环应用被系统挂起时，休息提醒可能要等到亮屏后才会触发。建议配合 Android 0.9.9 使用，手环向手机回传进度仍需真机验证。

0.4.12 修复手环等待回执时无法接收手机勾选的问题。配合 Android 0.9.7，手机可以继续勾选其他组，也可以撤销等待期间从手机新增的勾选。手环保留尚未确认的本地组记录、RIR 和撤销操作。动作页和休息页会显示“等待回执”“收到进度”或“已同步”。实际回传仍需在真机上确认。

0.4.11 修复手环已完成部分组时，手机切换计划后手环一直显示“计划暂存”的问题。使用 Android 0.9.6 在计划页选择另一份计划并点“推送计划”或“去训练”，开启自动覆盖或确认切换后，手环会放弃旧训练的未完成记录并打开新计划。普通同步和重复下发同一份训练仍保留进度。已结束的训练继续按原流程确认和保存。

0.4.10 修复手环先收到计划、后收到连接通知时漏发回执的问题。配合 Android 0.9.5，手环收到相同计划也会显示“收到计划”。手环只在发送计划回执明确失败时最多补发两次。重发同一计划会保留已经完成的组。组记录仍以对应的进度回执为准。

0.4.9 修复上次训练缺少手机回执时，重新打开应用仍停在“训练完成”、无法接收新计划的问题。已确认完成的记录会单独暂存并继续补发。尚未确认时，收到新计划后仍可撤销最后一组，也可点“完成”保存并切换。手环存储失败时保留旧训练，允许重试。

0.4.8 修复手环模拟器点击“调整本组”和“完成本组”时触发系统重启的问题。启动后通过 [设备信息接口](https://iot.mi.com/vela/quickapp/zh/features/basic/device.html) 在本地识别目标机型。只有型号或产品代号匹配小米手环 9 Pro 且分辨率为 336 × 480 时，才会请求[短震或长震](https://iot.mi.com/vela/quickapp/zh/features/system/vibrator.html)。模拟器、信息缺失及未识别设备跳过震动，训练、计时和保存仍可继续。最后一组只请求一次训练完成长震。

0.4.7 兼容 Workout Protocol V1 和已有 v3 存档，主要修复以下问题。

- 手机跳组训练后，手环优先显示未完成的组。手机回传相同的完成组时，手环保留调整值、RIR 选择页、休息计时和撤销顺序。
- 手环按顺序写入训练记录，核对回执的计划和进度时间戳，避免旧消息覆盖新进度。存储失败时，完成页允许重试。
- 重连后忽略过期的连接状态。

组间倒计时和到时震动由手环本地处理，支持按动作设置休息时长和临时调整。手环应用在息屏期间如果被系统暂停，可能在唤醒后才震动。已验收的签名包仍可从 [v0.4.5](https://github.com/RogerLang/lianleme-vela/releases/tag/v0.4.5) 下载。

0.4.5 已完成 Xiaomi Smart Band 9 Pro 真机验收。当前验证覆盖训练、调整、休息、完成、震动、退出、Launcher 图标、RIR 0–5、手机 ↔ 手环双向进度同步、断连恢复、手机 App 进程被强制结束后的进度恢复、最新训练计划下发、新旧计划交接，以及息屏再亮屏后的训练页布局恢复。完成本轮联合回归后未发现新的已知功能问题。

0.4.5 保留 Workout Protocol V1 与 `lianleme.workout.state.v3` 本地状态结构，并完成页面控制器职责拆分：纯训练计算、storage 与 interconnect transport 各自由独立模块负责。此前基于 0.4.3 发现并修复的息屏 / 亮屏训练卡片上移问题已包含在 0.4.5 中，并再次通过正式版本真机验证。0.4.4 未发布，版本直接从 0.4.3 跳到 0.4.5。

当前版本继续使用与 Android `io.github.rogerlang.lianleme` 对齐的包名与签名身份，用于 Xiaomi `system.interconnect` 身份匹配。0.2.5 及更早版本使用 `com.rogerlang.lianleme.vela`，首次迁移到当前包名时需要先卸载旧包。

公开仓库不保存个人训练计划、训练记录、GitHub Token、Android keystore 或 PEM 私钥。

## 长期下载

每个首次出现且完成 `Vela CI → Signed Vela RPK` 的版本会自动归档到 GitHub Releases。Release Assets 中的签名 `.rpk` 用于长期保存与重新安装，不受 Actions artifact 保留时间影响；同时附带 `signing-certificate.txt` 供签名指纹核对。

自动 Release 表示该 commit 已通过 CI 并生成正式签名 RPK。真机验收状态以 README 中的当前基线说明和实际设备测试结果为准。已有版本不会被后续同版本构建覆盖。

## 当前功能

- 当前动作、组进度、重量和次数展示
- 双列主操作按钮
- 完成本组
- 普通工作组完成后记录 RIR 0–5
- 热身组跳过 RIR 记录
- 独立重量 / 次数调整页
- 组间休息倒计时
- `−30 秒 / +30 秒 / +60 秒`
- 休息页撤销上一组
- 结束休息并进入下一组
- 训练结束页撤销最后一组
- 训练完成后保存最终状态并退出应用
- 未同步完成记录保存在手环，连接后继续补发
- 本地状态恢复，包括 RIR 选择页恢复
- 演示训练完成确认后，下次启动自动回到第 1 组
- 绝对时间休息校时
- 已识别的目标手环支持完成组、休息结束与训练完成震动反馈
- Xiaomi `system.interconnect` 双向通道
- 从 Android 接收并持久化 Planned Workout
- 训练期间默认暂存新计划。手机明确要求接管时，可直接切换未结束的训练。已结束的训练收到回执或确认完成并单独保存后再切换
- plan 接收返回 `accepted / deferred` ACK，手机端可识别实际应用状态
- 手环完成组、撤销、完成训练后回传 progress snapshot
- 手机端进度变化同步回手环，并回传 `progress-ack`
- `actualRir` 作为可选进度字段双向同步
- 断连期间继续训练，连接恢复后补发当前 progress snapshot
- 息屏 / 亮屏恢复后保持训练页固定纵向几何

如果手机端暂时没有可用计划，手环保留公开演示计划作为开发 fallback。

## Workout Protocol V1

协议定义见 [`docs/WORKOUT_PROTOCOL_V1.md`](docs/WORKOUT_PROTOCOL_V1.md)。

V1 采用 workout / progress 快照：

- 手环启动或重连发送 `hello`。
- 手机回复当前 `plan`。
- 手环本地保存 plan 与训练进度。
- 新 plan 无法立即交接时返回 `deferred` ACK 并暂存，满足交接条件后自动应用。
- 手环关键训练变化后发送 `progress`。
- 手机训练进度变化后也可发送 `progress`，手环更新到对应组状态。
- 普通工作组可在 `completedRecords` 中附带可选 `actualRir`。
- 手机主 wearable bridge 统一处理实时消息与启动队列中的 `progress-ack`。
- 其他 workout identity 的 progress 不覆盖手机当前训练，会先进入持久化延后收件箱，再返回确认。
- 重新连接时再次交换当前 progress，补齐断连期间的数据。
- `workoutId + revision + planId` 完整 identity 匹配的 progress 才会修改当前训练会话。

## 代码结构

架构说明见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

当前运行时职责：

```text
src/pages/index/index.ux
  ├─ workout-runtime.js     纯训练计算与 state snapshot
  ├─ workout-store.js       system.storage owner
  ├─ workout-transport.js   system.interconnect transport owner
  ├─ workout-haptics.js     设备识别与震动保护
  └─ workout-protocol.js    Workout Protocol V1 owner
```

`index.ux` 负责页面生命周期、界面状态、休息计时和训练流程。CI 会检查页面是否绕过模块直接读写存储、创建互联实例或调用震动接口，并执行模块与页面回归测试。

## 本地开发

要求 Node.js 20。

```bash
npm ci
npm run check
npm run build
```

`npm run check` 会生成图标、执行静态 ownership 检查，并运行 `scripts/check-modules.mjs`，覆盖训练计算、存储、互联以及页面在断连、休息和恢复时的行为。

`npm run build` 会先生成 `src/common/icon.png`，再调用 Xiaomi `aiot-toolkit` 构建 RPK。产物位于 `dist/`。

### Smart Band 9 Pro 模拟器

日常 UI 调整推荐直接使用 Xiaomi AIoT-IDE 的 Vela 模拟器。目标真机参数：

```text
Xiaomi Smart Band 9 Pro (M2401B1)
336 × 480 px
rectangular
screen DPI 336
DPR 2.1
designWidth 336
```

推荐使用 `vela-watch-4.0` 镜像创建 `band` 类型的 336×480 Custom 模拟器。详细配置和调试流程见 [`docs/SMART_BAND_9_PRO_EMULATOR.md`](docs/SMART_BAND_9_PRO_EMULATOR.md)。

模拟器用于高频布局和基础交互迭代；震动、Launcher 图标、真实性能以及 `system.interconnect` 最终以 M2401B1 真机结果为准。

## CI

`.github/workflows/ci.yml`：

- Pull Request：metadata / ownership / module contract 检查 + macOS 真构建 RPK。
- `main`：检查、构建并上传 debug RPK artifact。
- `workflow_dispatch`：可手动构建 debug artifact。
- 依赖安装使用 `npm ci`，严格按 `package-lock.json` 构建。

`.github/workflows/signed-rpk.yml`：

- `main` 的 `Vela CI` 成功完成后自动触发签名 RPK 构建，不需要手动点 Run workflow。
- 自动签名只响应 `main` 的 push CI；Pull Request 不会接触签名 secrets。
- 自动签名 checkout 的是刚刚通过 CI 的准确 commit SHA，避免主分支后续变化导致构建内容错位。
- 保留 `workflow_dispatch` 作为手动兜底入口。
- 使用与 Android 正式 APK 相同的 keystore 派生 `private.pem` / `certificate.pem`。
- 签名文件只存在于 Actions 临时环境，构建后立即删除。
- 需要在本仓库 Actions secrets 中配置 `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`。
- 输出 `lianleme-vela-signed-rpk` artifact，用于手机 ↔ 手环互联与真机测试。

`.github/workflows/release.yml`：

- Signed Vela RPK 成功后读取当前版本号。
- 若对应 `v<version>` Release 尚未存在，下载刚生成的签名 RPK 并创建永久 GitHub Release。
- 自动 Release 只声明 CI 与正式签名包归档状态，不自动声明真机验收完成。
- 已经发布过的版本保持原有归档，不会被后续同版本构建替换。

Xiaomi 互联要求 Vela 与 Android 同包名、同签名。普通 debug RPK 可以验证构建和 UI；实际手机 ↔ 手环互联测试应使用同签名 RPK。

## 维护与发布流程

后续功能修改继续通过分支、PR、CI、自动签名包的流程进入 `main`，避免直接在已验证基线上做未检查修改。

```text
PR / main 变更
→ Vela CI
→ main CI 成功
→ Signed Vela RPK 自动构建
→ 首次版本自动归档到 GitHub Release
→ 真机安装并完成全流程测试
→ 更新真机验收状态
```

## 数据边界

手机端负责 Template、Candidate Workout、Planned Workout、WorkoutSession、Session、GitHub 同步和长期数据。

手环端负责训练期间显示、完成组、RIR、临时调整、休息提醒、本地恢复和离线 progress snapshot。

手环不直接访问 GitHub，不复制手机端完整 IndexedDB 数据模型。

## 图标

当前 manifest 使用：

```json
"icon": "/common/icon.png"
```

图标由 `scripts/generate-icon.mjs` 生成，192×192 RGBA，透明四角，圆形主体视觉直径约 186px。Xiaomi Smart Band 9 Pro 真机已识别为接近系统尺寸的圆形应用图标。
