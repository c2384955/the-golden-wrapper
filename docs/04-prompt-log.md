# Prompt Log — The Golden Wrapper

版本：实现中 v0.4 · 2026-10-31

作业要求：至少 **8 条** prompt，含至少 **2 次**改进示例。评分表 Excellent 档要求 **3+ 次迭代**，所以我们按 **10–12 条、3 条迭代（R1–R3）** 准备，另记 **≥2 条手工修改（M1–M2）**。

**规则（来自 [docs/02-standards.md](02-standards.md) §7）**
- Prompt **原文记录**，不翻译、不改写、不补写；可以附一句中文说明，但原文必须在。
- "输出摘要"写事实：生成了什么、哪里不对、关键报错文字。
- "我的判断"写人的决定：接受哪部分、改了哪句 prompt、为什么。
- 迭代条目编号加 `R1/R2/R3`；手工修改单独用 `M1/M2`。
- 只记录真实发生的交互。

> 范围说明：本表记录**实现阶段（M1–M6）**的真实交互。设计阶段（文档 v0.1–v0.3）的对话如老师要求计入，可另附一页，不混进本表。

## 1. 主记录表

> 工具说明：本轮实现使用 DeepSeek Harness（deepseek-flash）的 Agent Teams；Lead 通过 `spawn_teammate` / `send_message` 下发真实 prompt。完整初始任务 prompt 保存在共享任务板 task-1..task-9 的 description 中（实际发送到组员的版本同义）；下表按时间记录关键 steer/iteration prompt 原文节选与真实输出。

| # | 阶段 | 日期 | 工具 | Prompt（原文） | 输出摘要 | 我的判断 | 下一步 / 迭代 |
|---|---|---|---|---|---|---|---|
| 01 | 垂直切片 | 10-31 | DeepSeek Harness Agent Teams → interaction-dev | "Lead answers: 1) M1 priority: one-crate six actions + pointer lock/fallback + drag clamp + HUD. Do NOT block on tech board. If the six-action flow is green and time allows, you may add defensive board hover/raycast ... 2) Agree: after press, call GW.world.objects.resetRig() ... 3) Exact recycle funnel for M1: GW.core.economy.recycle(state, n) ... 4) ... 'onSecondaryUp' should always end drag cleanly ..." | interaction-dev 交付 pointer lock + Q/E/R/F 降级、WASD/边界/桌碰撞、每 2 帧射线、右键拖动 clamp、六动作状态机；自测 88/88。发现 spawn 到木箱 2.45m 超出 2.4m，以及 PRY ZONE 贴图镜像。 | 接受 M1 交互与回收漏斗；不把世界坐标问题算作交互问题，转 world-dev 修复。 | R1 交给 world-dev 修 spawn/贴图；M2 再买板/吃糖。 |
| 02 | 测试 | 10-31 | DeepSeek Harness Agent Teams → qa-dev | "Excellent P0 report; thanks. New task-6 is on the board: 'M1 QA extension: world objects, drag clamp and six-action flow on integrated build'. Please claim it and rerun against .tmp/build/lead-check2.html ... Key focus: interactables count, tableRect/tableTopY/zones, right-button drag clamp, six-action sequence end-to-end (+3 FOIL), fallback controls, screenshots. Use trusted CDP input where possible; a ?qa=1-only page helper for aiming is acceptable..." | qa-dev 用 Python stdlib CDP harness 在 Chrome/Edge 跑 M1：130 PASS / 0 FAIL / 0 SKIP（每浏览器），含六动作 +3 FOIL、拖动 clamp、fallback、暂停恢复、无 console/网络。 | 接受 QA 报告；要求测试必须用可信输入与真实 build hash，不用推测。 | M1 Gate 完成；后续每次 build 都重新跑。 |
| 03 | 数值 | 10-31 | DeepSeek Harness Agent Teams → rules-dev | "Lead status/check: ... Important balance finding from your current balance_sim.py (200 runs, current tuning): normal total p50 = 12:53 ... far from the 3:20-3:40 target ... run --sweep/cost-scale sensitivity and send Lead a concrete recommendation for src/tuning.json ... Do NOT edit tuning.json yourself ..." | rules-dev 修好 0-byte 编码问题；core 24/24；确认自动产出只在买机器后计入；1000×3 模拟给出 T2 成本 ×0.16、pBase 0.0007、guard 220/170；预期 normal p50 3:31、p95 3:38、slow p95 4:47、fast p50 2:52，GDD 5 项 PASS。 | 接受建议并亲自跑 `balance_sim.py` 复核（默认 tuning 下 PASS），把 T2 调为 14/24/35/51/77、pBase 0.0007、guard 220/170；同时改 GDD 6.4/8.2/9.3/附录 B/C。 | R2 完成；M4 用真人 5 局再验。 |
| 04 | 修复 | 10-31 | DeepSeek Harness Agent Teams → world-dev | "Interaction-dev's M1 integration report is in; two M1 world fixes requested before you finish ... 1) Spawn UX: at spawn (0,1.6,-1.75) the nearest pallet crate point is ~2.45-2.48m from the eye, just beyond TUNING interact range 2.4m ... 2) The floor decal text 'PRY ZONE' renders mirrored in screenshots. Fix the Canvas texture orientation/UV ..." | world-dev 把 pallet 移到 x=-1.65、pry 移到 -0.55、trayWork 0.30、tearPad 0.95；最近 crate face 2.036m；把横向贴图旋转 180°，PRY ZONE/PRESS 正向；自测 QA 130/130。 | 接受两处修改；保持 table/board/spawn 契约不变。 | R1 完成；进入最终 M1 验证。 |
| 05 | 分工 | 10-31 | DeepSeek Harness Agent Teams → world-dev | "Alignment approved. Keep your shadow decals behind the Lead-owned board planes; they are clear of both board faces. No need to modify board.js; I'll keep the board planes at the anchor positions you listed. Keep GW.world.spawn exported and preserve boot hooks ... The winter-window + door placement sounds good; keep the tech-board wall clear. Report mesh/draw-call stats and screenshots when task-1 is green." | world-dev 交付 anchors `{techBoard:{x:0,y:2.15,z:2.925,rotationY:PI,w:2.4,h:1.6}, noticeBoard:{...}}`、背板阴影、完整房间与 crate rig；108 mesh/49 idle draw calls/2 lights，QA 130/130；screenshots 在 .tmp/world/e2e-final2/。 | 接受 world 与 Lead board 的锚点/层叠边界；不合格的装饰件被砍以守住 120 mesh 预算。 | 世界层 M1 冻结；M2 在 108 mesh 基础上复用几何。 |
| 06 | 交互 | 10-31 | DeepSeek Harness Agent Teams → interaction-dev | "Great M1 report. New task-7 is on the board: 'M2 interaction: tech-board purchases, eat/Sugar Rush, tool-merged actions and HUD'. Please claim it and implement per description. Key integration points: - GW.world.board.getInteractables() ... - Eat visual: world-dev will add objects.eatChocolate(index) ... - Peeler: one action peels all 3 bars ..." | interaction-dev 开始 M2 板/吃糖/peeler；因 M1 快照需要冻结，主动 RESTORE 四个文件到 M1 checkpoint（sha c0fe7e96…），M2 WIP 保存到 .tmp/m2-wip/；恢复后 build 895,674B/42f4…，交互 harness 89/89。 | 接受「先冻结 M1、再开 M2」的纪律；M2 代码不进入 M1 tag。 | M2 go 后恢复 task-7。 |
| 07 | 测试 | 10-31 | DeepSeek Harness Agent Teams → qa-dev | "M1 source restored/frozen; Lead rebuilt game/the-golden-wrapper.html from the M1 snapshot. New build: 895,674 B, sha256 42f43402... The earlier c612... build was contaminated with M2 WIP and is NOT the tag snapshot. New board task-9: 'M1 requalify frozen snapshot'. Please claim it, run your frozen harness (134,345 B, sha256 8a5a092c...; do not edit it) against this exact game build with Chrome+Edge, report counts/build hash/failures. Then stay held for 'M2 go'." | qa-dev 在 895,674B / `42f43402…` 冻结 build 上重跑：Chrome 130/130、Edge 130/130、0 FAIL / 0 SKIP；六动作 +3 FOIL、drag clamp、fallback、pause、0 console/network；截图与 report 在 .tmp/qa/。 | 接受为 M1 tag 的唯一证据；headless FPS 不作为教室结论。 | commit + tag `v0.4-vertical-slice`；M2 go。 |
| 08 | 分工 | 10-31 | DeepSeek Harness Agent Teams → world-dev | "Status check: interaction M1 is complete; Lead is ready to integrate. Your world files last changed 13:08 ... Please send your M1 completion report now with: task-1 status, final spawn/pry/press coordinates (did you fix the 2.4m spawn issue?), API changes, mesh/draw-call stats, screenshot paths, known issues. If you are still fixing the spawn distance, finish that first, then report; don't expand scope into M2 yet. M2 world task-8 is queued and blocked on task-1." | world-dev 报 task-1 完成：130/130、108 meshes、49 idle draw calls、截图/报告；请求 M2 go 前保持只读，防止半成品 mesh 进入 M1 snapshot。 | 接受；要求先提交 M1 再开 M2。 | M2 go 后 task-8。 |
| 09 | 交互 | 10-31 | DeepSeek Harness Agent Teams → interaction-dev | "M2 GO. M1 tagged `v0.4-vertical-slice` (commit adc3653, build 895,674 B / 42f43402…). You are cleared to restore `.tmp/m2-wip/{interaction.js,drag.js,hud.js,input.js}` and continue task-7 (board purchase, eat/Sugar Rush, peeler, HUD). World-dev is starting task-8 in parallel with eatChocolate(index), peelTray() and setActionSpeed(mult); core APIs (buyNode/eat/hunt) are frozen. Keep boot contract unchanged; Lead is editing boot/board only. Build `.tmp/build/interaction-m2.html` and report with exact harness evidence; do not commit." | interaction-dev 复现 M2 WIP 并完成：板 raycast/UV/buy 全部 reason 反馈、吃糖/禁吃、crowbar/tongs/peeler 合并、部分托盘 +2 FOIL、速度同步；M2 harness 70/70，M1 回归 89/89；截图 m2-board/tools-sugar/board-conveyor。 | 接受 M2 交互；要求保持「原始 raw press timing 530ms」和 worldBusy guard。 | 集成后由 QA 跑 232/232。 |
| 10 | 数值/规则 | 10-31 | DeepSeek Harness Agent Teams → rules-dev | "M2 GO. M1 tagged ... Tuning has been applied exactly as recommended: T2 14/24/35/51/77, pBase 0.0007, guard 220/170; simulator default now PASS (normal p50 3:31). Claim task-11: verify buy gates/challenge events/save+DEMO normalization/hunt/claimGolden and boot event contract; fix only core files; report test counts + any gaps." | rules-dev：39/39 core tests PASS；修复 CONTINUE 时 pending golden 重播一次 `goldenSpawn restored:true`，以及 ended 后 hunt no-op；确认 DEMO 下 core 零 save 写入、claim 只一次、事件契约与 boot 对齐；build 930,685B。 | 接受；新增 pending-golden 行为交给 QA 浏览器验证。 | M2 QA 已覆盖；M3 复用。 |
| 11 | 测试 | 10-31 | DeepSeek Harness Agent Teams → qa-dev | "M2 GO. ... Claim task-10 and extend the harness for M2: board hover/buy/locked gates, all 13 nodes with QA-granted foil, C1/C2, Sugar Rush eat/block/countdown, save/CONTINUE reload, DEMO read-only isolation, plus M1 regressions. Target `.tmp/build/*m2*.html` first, then Lead's integrated `game/` build. Do not edit src/game/docs. Report actual pass/fail and screenshot paths." | qa-dev：M2 build 936,797B/`211b80d1…` 在 Chrome 与 Edge 各 **232 PASS / 0 FAIL / 0 SKIP**；13/13 节点、C1→C2→T3、Sugar 120s、save/CONTINUE、DEMO 只读、pending-golden 恢复、M1 回归均 PASS；0 console/network。初次 all-13 尝试因测试给的 500 FOIL 不够（T3 差 4）而失败，Lead 判断为测试预算问题，QA 用 5000 FOIL 后全绿。 | 接受为 M2 gate；headless FPS 不作为教室结论。 | commit + tag `v0.5-tech-tree`；M3 go。 |
| 12 | 3D/世界 | 10-31 | DeepSeek Harness Agent Teams → world-dev | "M2 GO. M1 tagged `v0.4-vertical-slice` (commit adc3653, build 895,674 B / 42f43402…). Begin task-8 now: restore/extend M2 world; add eatChocolate(index), peelTray(), setActionSpeed(mult) with the precise semantics you cross-checked ... T1/T2/T3 visuals + setAutomation; keep anchors/zones/API and mesh ≤120. Build `.tmp/build/world-m2.html`, test owned-node states, report mesh/draw stats + exact APIs. No game/docs/boot/board edits; no commit." | world-dev：T1 工具架、T2 传送带/缠绕机/回收槽/涡轮/第二线、T3 探测器全部 node-gated；eat/peel/speed API；115/120 meshes，50 idle draw calls；5 循环、all-nodes、eat/peel/speed 证据；QA 130/130 on world-m2。已知：M3 golden 需复用 kit，mesh 余量 5。 | 接受 M2 world；M3 前需注意 mesh 预算与 sugar flash 强度。 | M3 inspection/golden/ending。 |

阶段取值建议：`垂直切片` / `交互` / `手感` / `数值` / `内容` / `修复` / `测试`。

## 2. 迭代记录（必须 ≥ 3 条）

同一条 prompt 被改进时，**重复填写原文**并标注版本：

| 对应编号 | 迭代标记 | 原 prompt 的问题 | 新版 prompt 改了什么 | 效果 |
|---|---|---|---|---|
| 04 | R1 | 初始世界实现把 pallet 放在 x=-2.25，最近 crate 面距 spawn 眼 2.45–2.48m，超出 2.4m 交互范围；同时 PRY ZONE 地面贴图镜像。 | 改成明确坐标与验收：pallet -1.65 / pry -0.55 / trayWork 0.30 / tearPad 0.95，最近面 ≤2.4m；横向贴图旋转 180° 并在 spawn 侧截图确认。 | 最近 crate face 2.036m；PRY ZONE/PRESS 正向；qa 130/130。 |
| 03 | R2 | 初始 TUNING 下 `balance_sim.py` normal p50 12:53，远超 3:20–3:40；原因是 543 FOIL 的 C2 成本墙。 | 要求先跑 `--sweep` 给具体建议，再由 Lead 只改 `src/tuning.json`：T2 14/24/35/51/77、pBase 0.0007、guard 220/170；同步 GDD 6.4/8.2/9.3/附录 B/C。 | 1000 局×3 seeds：normal p50 3:31/p95 3:38，slow p95 4:47，fast p50 2:52，GDD 5 项 PASS。 |
| 02 + 07 | R3 | 早期 QA 的 pointer lock/WASD/pitch 检查出现假阴性（headless 页面未聚焦、输入方式不对），不能据此判 bug。 | 在 QA prompt 中明确 `Page.bringToFront`、可信 CDP 输入、冻结 build hash；交互层也把锁定目标改为 canvas 并处理首次 mousemove。 | Chrome/Edge 130/130，pointer lock 在 CANVAS 成功，fallback 与六动作均可用。 |

## 3. 手工修改记录（必须 ≥ 2 条）

| 编号 | 文件 / 位置 | 改了什么 | 为什么人工改（AI 哪里没做好） | 对应 prompt 编号 |
|---|---|---|---|---|
| M1 | | | | |
| M2 | | | | |

## 4. 提交前自检

- [ ] 主表 ≥ 8 条，实际目标 10–12 条
- [ ] 迭代记录 ≥ 3 条（R1–R3），且主表里能找到对应原文
- [ ] 手工修改 ≥ 2 条（M1–M2），并能在最终代码里指出位置
- [ ] 所有 prompt 均为原文，没有事后补写
- [ ] 与最终代码对得上（记录里提到的功能/修复确实存在于成品）
