# 鼠标问题诊断记录 — v0.7

版本 v0.5.0 · 2026-10-31 · 状态：工程加固已设计/实施中；**用户真实环境未验证**

## 1. 用户报告

原话（2026-10-31）：

> 鼠标总是闪烁到某个位置，或被限制在某个范围不能往某方向移动。改为只支持鼠标移动视角，优化手感，不要动或限制玩家的鼠标。

补充（2026-10-31 v0.7 计划确认）：

- Chrome 中，**外接鼠标**和**笔记本触控板**都会出现。
- 用户本轮无法抽时间做真实环境诊断/录屏；因此本轮只做工程加固，并如实标注未在用户环境验证。

## 2. 本机环境（agent 真实运行，不是推测）

| 项 | 值 |
|---|---|
| OS | Windows 11（Console session） |
| Chrome | 156.0.8078.48（headed，非 headless） |
| Edge | 156.0.4314.56（headed） |
| 显示 | 2560×1600 物理，150% 缩放；逻辑 1707×1067 |
| 鼠标设备 | HID-compliant mouse（ASUS 0B05 / 第二 HID）+ ASUS Precision Touchpad |
| 相关后台 | GlideXRemoteService、MuMuNxService/MuMuRemoteService（仅记录，未证明参与） |
| 输入工具 | CDP `Input.dispatchMouseEvent` + Win32 `SendInput`（`mouse_event` 相对移动）+ `GetCursorInfo/GetCursorPos` |

## 3. 复现方法

1. `chrome.exe --remote-debugging-port=0 --user-data-dir=.tmp/profile ...`（headed，非 headless）；
2. `Page.bringToFront()` + `SetForegroundWindow` 聚焦；
3. 注入 `pointerlockchange/error`、`mousemove`、`focus/blur/visibility` 记录器，并包装 `Element.prototype.requestPointerLock`；
4. 用受信任 CDP 点击 `PLAY`；
5. 用 Win32 相对鼠标移动模拟真实物理输入，同时读取 `GetCursorInfo`（是否隐藏）与游戏视角；
6. 用 `unadjustedMovement:true` 对比。

## 4. 观察结果

### 4.1 正常路径

- Pointer lock 获取在 `#game-canvas` 上成功；`pointerLockElement = canvas`。
- 锁定时 OS 光标被隐藏：`GetCursorInfo().flags & CURSOR_SHOWING == 0`；退出锁后恢复。
- 锁定 5 秒无自发丢失；只请求 1 次；无 `pointerlockerror`。
- Chrome 和 Edge 结果一致。
- 物理相对移动能稳定转视角；`Esc` 退出后显示暂停层，点击可恢复。

### 4.2 发现的两个真实手感/尖峰问题

| 现象 | 数据 | 影响 |
|---|---|---|
| 未关闭鼠标加速 | 物理注入 40 单位，普通模式 `movementX≈106`（150% DPI + Windows 指针加速）；`unadjustedMovement:true` 时 `movementX=40` | 灵敏度随系统设置/DPI 变化，手感不稳定 |
| 锁定后首个 movement 尖峰 | 默认模式首次物理移动记录 `movementX=410`（实际注入 40）；游戏用 `ignoreNextMove` 只丢一个事件 | 若尖峰被拆成多个事件，或恢复锁定时，视角会瞬间跳到某处，容易被感知为“闪烁/被限制” |

### 4.3 失败/焦点路径

- 页面在**后台 tab**（未激活）时 `requestPointerLock()` 返回 `WrongDocumentError: The root document of this element is not valid for pointer lock`。
- 当前 M3 实现在这类瞬态失败后会进入永久键盘 fallback；用户可能失去鼠标视角。真实环境中的“第一次点击被焦点/系统打断”可归入此类。

### 4.4 尚未复现的部分

- Agent 无法实际用手指操作触控板，也无法观察用户屏幕上的 OS 光标；**“可视光标闪烁到某位置/被限制在某个范围”没有在 agent 环境复现**。
- 因此不能断言用户症状的根因，也不能声称已修复。CSS `cursor:none`、raw input、尖峰过滤、瞬态重试是针对已知风险的措施；最终仍需用户在 Chrome + 触控板/外接鼠标上跑 `?diag=1` 或录屏确认。

## 5. v0.7 修法（已实施/实施中）

1. 单一稳定 lock 元素 `#game-canvas`；不在普通动作点击时重复请求。
2. `requestPointerLock({unadjustedMovement:true})` 优先，失败回退普通；raw 模式用 `rawSensitivity`（0.0055）而不是被加速的 0.0022。
3. 锁后 400ms 丢弃全部 movement，再用 settle 安静守卫（140ms/500ms cap）吞掉回中小事件，并过滤疑似 warp 的单事件大增量/空闲小噪声；启动 900ms 内累计视角上限 0.6 rad，防止 300°+ 跳变。
4. 锁定时 `body.is-locked` + CSS `cursor:none`，即使浏览器原生隐藏偶发失效也不显示游戏光标；暂停/fallback 恢复光标。
5. 瞬态 `WrongDocumentError/NotAllowedError/SecurityError` 不永久 fallback：显示 CLICK TO LOOK，下一次点击重试；只有明确不支持/连续真实失败才 Q/E/R/F 键盘降级。
6. 不做任何光标 warp/夹取/模拟；不做屏幕边缘停视角。
7. `?diag=1`：屏幕文本诊断（lock target/raw/requests/losses/spikes/moves/first deltas/focus/visibility/last error/cursor hidden），供用户以后 30 秒复现并回传截图/录屏。

## 6. 用户以后如何帮我确认

1. 用 Chrome 打开 `game/the-golden-wrapper.html?diag=1`；
2. 点 PLAY；按屏幕提示：慢速画一圈 → 四个方向推 → Esc → 点击恢复；持续约 30 秒；
3. 截图或录屏诊断面板（最好也录到鼠标实际表现）；
4. 告诉我浏览器版本、用的是触控板还是外接鼠标、是否远程桌面/串流。

## 7. 状态

- **工程加固**：已实现（input/boot/shell），并通过 browser-free 静态检查；`check_copy` 增加 12 条 cursor-control guards（禁止 screenX/pageX/clientX/SetCursorPos/mouse_event/warp 等），当前 build PASS，证明代码不主动移动/夹取光标。
- **本机 headed 自动验证**：只做到旧快照上的 pointer lock/raw/隐藏光标/暂停恢复；**新 build 因用户账号安全事件暂停浏览器自动化，未复跑**。
- **用户真实环境**：**未验证**。用户已明确“不用继续排查这个了”；因此不再继续鼠标诊断，只保留工程加固与静态守卫。在用户确认前，不得在 README/最终报告/验收中写“鼠标已修复”。
- **浏览器验收**：Chrome/Edge 运行暂时 HELD；不要在未获用户授权时启动浏览器/profile。
