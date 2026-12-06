# 历史记录（归档）— v0.7.2 之前

> 本文件只存放历史版本、历史验收修改、历史模拟/测试与检查点。**除本文件与 [docs/04-prompt-log.md](04-prompt-log.md) 外，其他文档只记录当前状态。**
> 当前实现合同：[docs/20-v0.7.7-contract.md](20-v0.7.7-contract.md)；规则基础 [docs/16-v0.7.4-contract.md](16-v0.7.4-contract.md)；v0.7.5/19 视觉合同为历史。
> 历史专项文档（保留）：[docs/10-v0.7.1-acceptance-changes.md](10-v0.7.1-acceptance-changes.md)（v0.7.1 验收，已归档）、[docs/08-mouse-diagnosis.md](08-mouse-diagnosis.md)（鼠标诊断记录）。

## 1. GDD 版本变更（v0.1–v0.5.1）

| 版本 | 日期 | 变更 |
|---|---|---|
| v0.1 | 2026-10-31 | 初版 2D 设计 |
| v0.2 | 2026-10-31 | 改 3D 第一人称、无按钮、单货币 |
| v0.3 | 2026-10-31 | three.js 内联、Sugar Rush 120s、3D 不可降级 |
| v0.4 | 2026-10-31 | M1–M3 实现合同、数值/存档/测试 |
| v0.4.1 | 2026-10-31 | balance 校准 T2 156、金券 pBase/guard |
| v0.4.2 | 2026-10-31 | M3 检查点、v0.7 需求入口 |
| v0.4.3 | 2026-10-31 | 用户确认 v0.7 可见/经济/左右键 |
| v0.5.0 | 2026-10-31 | v0.7 实施设计：箱堆+正常墙、24,000 库存、可见实例化、左右键新流程、14 节点（stack 18）、金券块单位、save v2、单窗假景深、单点准星、鼠标工程加固（用户环境未验证）、自动化保留但未整合 |
| v0.5.1 | 2026-10-31 | v0.7.1 验收修改：箱内巧克力带糖纸+独立拆纸垫（12）+拆纸（裸巧克力托盘 24）、Tongs/Peeler 合并；多开板条箱（openCrates[]，数据不限+实例化开壳/箱内箱）、侧板脚本化抛物掀飞+持久化；盒内渲染优化；拿箱手模；save v3（v1/v2 迁移）；balance 重校 |

## 2. v0.7.1 验收修改（2026-10-31，已被 v0.7.2 取代）

原始记录见 [docs/10-v0.7.1-acceptance-changes.md](10-v0.7.1-acceptance-changes.md)。要点：

- 箱内巧克力带糖纸 → 独立拆纸垫（容量 12，位置 x=2.45,z=0.85）→ 左键拆 1 块 → 裸巧克力托盘（24）→ 压机只结算裸巧克力。
- Tongs：拿 1 + 拆 1 直接进托盘；Peeler：拿一层 6 + 全部拆纸；基础流程每块两次动作。
- Hunt 只在拆纸/自动产出计数；C1 只算回收的裸巧克力。
- openCrates[] 多开、持久化；开壳/箱内箱实例化（≤50 / ≤400）；侧板脚本化掀飞。
- 盒内渲染补内衬/侧壁/底板；桌面打开箱显示顶层 6 块 + `LAYER n/10`。
- 拿箱手模 0–3 个；HUD `IN HAND n/3`。
- save v3（openCrates[]、tearPad.wrapped）；DEMO fixture 更新。
- 当时代码/静态：core 435/0、balance PASS（normal p50 3:37/p95 3:45、slow p95 4:52、fast p50 2:51）、static 27/0；Chrome/Edge 运行验收 HELD。

## 3. v0.7.1 检查点

- commit `6e54a2d`，tag `v0.7.1-checkpoint` 指向其后文档提交 `2679cdf`。
- build `game/the-golden-wrapper.html` 1,087,135 B / sha256 `96277dde…`。
- 当时未做：Chrome/Edge 运行验收（HELD）、真人 5 局、教室 fps、M4、M1/M2 手工修改；V0.7.2 起按 docs/11/docs/12 执行。

## 4. 历史浏览器验收（M1–M3，Chrome/Edge）

| 日期 | 浏览器 | 分辨率 | 帧率 | 结果 | 备注 |
|---|---|---|---|---|---|
| 2026-10-31 | Chrome 156.0.8078.48 | 1280×720 | headless ANGLE/D3D11 Intel UHD：title 200.6 / play 240.2 | PASS 130 / FAIL 0 / SKIP 0 | M1 build 895,674 B sha256 `42f43402…`；file:// + 断网等价（0 网络资源）；六动作 +3 FOIL、drag clamp、pointer lock/fallback、暂停恢复、0 console error/warning |
| 2026-10-31 | Edge 156.0.4314.56 | 1280×720 | headless ANGLE/D3D11 Intel UHD：title 196.1 / play 240.2 | PASS 130 / FAIL 0 / SKIP 0 | 同上；headless FPS 不是 vsync 限制，教室机器实测留到 M6 |
| 2026-10-31 | Chrome 156.0.8078.48 | 1280×720 | headless ANGLE/D3D11 Intel UHD：title 115.3 / play 188.5 | PASS 232 / FAIL 0 / SKIP 0 | M2 build 936,797 B sha256 `211b80d1…`；13/13 节点、C1→C2→T3 解锁、Sugar Rush 120s、save/CONTINUE、DEMO 只读、pending-golden 恢复、0 console/network |
| 2026-10-31 | Edge 156.0.4314.56 | 1280×720 | headless ANGLE/D3D11 Intel UHD：title 115.2 / play 190.9 | PASS 232 / FAIL 0 / SKIP 0 | 同上；M2 门禁完成 |
| 2026-10-31 | Chrome 156.0.8078.48 | 1280×720 | headless ANGLE/D3D11 Intel UHD：title 83.2 / play 132.7 | PASS 280 / FAIL 0 / SKIP 0 | M3 build 959,069 B sha256 `623dd026…`；真实 C1→C2→C3、金券 spawn/beam/claim、结局 facts/credits/no-scroll/PLAY AGAIN、DEMO、pending-golden、M2/M1 回归；0 console/network |
| 2026-10-31 | Edge 156.0.4314.56 | 1280×720 | headless ANGLE/D3D11 Intel UHD：title 118.0 / play 192.9 | PASS 280 / FAIL 0 / SKIP 0 | 同上；M3 门禁完成 |
| 2026-10-31 | Chrome / Edge（v0.7.1） | 1280×720 / 1920×1080 | 浏览器运行 **HELD** | **未跑** | 用户账号安全事件后暂停；不得预填 |
| 2026-10-31 | 静态 / Node / Python（无浏览器） | — | — | core 435/0；balance PASS；static 27/0；world Node 238/238；interaction Node 186/186 | v0.7.1 build 1,087,135 B / `96277dde…`；`check_copy` 14 节点/50×8×60/save v3/拆纸垫 12/托盘 24/cursor guards 12；**不是 Chrome/Edge 运行验收** |

## 5. v0.7.1 balance 结果（历史）

`tools/balance_sim.py --runs 1000`（v0.7.1 模型，**模拟是下界，不是真人实测**）：

| 玩家档位 | 中位数 | p05 | p95 | 最长 | 达标 |
|---|---|---|---|---|---|
| 慢 | 4:45 | 4:03 | 4:52 | 4:54 | 是（p95 ≤5:00） |
| 普通 | **3:37** | 2:58 | **3:45** | 3:47 | 是（3:20–3:40；p95 ≤4:40） |
| 快 | **2:51** | 2:24 | 3:00 | 3:01 | 是（中位数 ≥2:50） |

可选的“全部 24,000 清空”（不是验收门槛）：慢 241:24 / 普通 172:55 / 快 130:07。

## 6. v0.7 backlog 版本记录（v0.4.2–v0.5.2）

| 版本 | 日期 | 变更 |
|---|---|---|
| v0.4.2 | 2026-10-31 | 初版 v0.7 需求/影响/待确认（板条箱墙草案） |
| v0.4.3 | 2026-10-31 | 确认只渲染可见部分、经济不重算、可慢玩、左/右键职责 |
| v0.5.0 | 2026-10-31 | 计划批准：改为箱堆+正常墙；自动化保留/延后；stack 14 节点 18 FOIL；鼠标工程加固但用户环境未验证；接口合同 docs/09；M5.0–M5.4 实施中 |
| v0.5.1 | 2026-10-31 | 用户验收反馈：带糖纸+独立拆纸垫、盒内渲染优化、多开箱+脚本化掀板+持久化、拿箱手模；save v3；数据不限+实例化多开；balance 重校，代码/静态完成，浏览器验收 HELD |
| v0.5.2 | 2026-10-31 | 保存阶段性检查点 commit `6e54a2d` / tag `v0.7.1-checkpoint`；写入下一轮 v0.7.2 提示词 docs/11 |

## 7. v0.7.2 之前的稳定 tag

| tag | 内容 |
|---|---|
| `v0.1-docs` | v0.1 文档基线 |
| `v0.2-3d-docs` | v0.2 3D 第一人称设计基线 |
| `v0.3-prep` | v0.3 实施前基线 |
| `v0.4-vertical-slice` | M1 垂直切片：可走仓库、pointer lock、六动作、FOIL、双浏览器 130/130 |
| `v0.5-tech-tree` | M2 科技树、C1/C2、Sugar Rush、存档/CONTINUE/DEMO；Chrome+Edge 232/232 |
| `v0.6-inspection` | M3 检查模式、金色糖纸、结局、DEMO；Chrome+Edge 280/280 |
| `v0.7.1-checkpoint` | v0.7.1 阶段性检查点（WIP，非最终） |


## 8. v0.7.2 验收/检查点（历史）

- 代码/静态：build `1,243,080 B / sha256 99c84f11…`；core 605/0、select 122/0、interaction 138/138、static 29/0、balance 1000×3 PASS（normal p50 3:36/p95 3:39；slow p95 4:35；fast p50 2:57）。
- 内容：物理比例（巧克力 0.18×0.032×0.095、箱 0.572×0.35×0.222、板条箱 1.19×0.74×0.49、箱堆 7.19×2.99×1.99 m、房间 15×10×5）；倒箱成堆/逐块拖拽/拆糖动画/窗外 3D/去冷却/遮挡拾取；save v4。
- 未做：Chrome/Edge 运行验收 HELD；真人 5 局、教室 fps、M4、M1/M2 手工修改；未打 tag。
- 已知问题：旧文档把“箱堆/主窗”写成屏幕左侧，实际面向主窗时屏幕右 = 世界 -x，v0.7.3 已修正；旧压机/拆纸垫/Tongs/Peeler/Gloves 已在 v0.7.3 移除。

## 9. v0.7.3 变更摘要（历史）

- 布局：桌面右→左箱位 → 工作区 → 托盘 → 东墙传送带舱门；箱堆/主窗不动。
- 交互：右键拿放巧克力/箱子；长按 700ms 拆整叠；撬棍 1 下/无撬棍 4 下；拖拽只保留托盘。
- 系统：单托盘科技解锁/自动放置；桌面 5 固定堆+8 散堆、托盘 24 堆叠；传送带回收替代压机；14 节点/C2 156；save v5；放大拾取代理。
- 真实门禁：build `1,234,597 B / bf41db00…`；core 523/0、select 113/0、interaction 69/69、static 32/0、balance 1000×3 PASS（rebaselined）。
- 平衡：normal ≈5:16（集成 5:27）、slow ≈7:03（7:18）、fast ≈4:07（4:15）；原 3–5 分钟目标未达成，用户 2026-10-31 知情接受保留 156 成本。
- 仍未做：Chrome/Edge 运行验收 HELD；真人 5 局、教室 fps、M4、M1/M2 手工修改；未打 tag。

## 10. v0.7.4 变更摘要（历史）

- 经济：2 FOIL/块（拆 +1、送窗口 +1）；`t2-double` 手动拆 +2（合计 3/块）；`t2-free-taste` 无冷却吃 +0.5；C1 改为手动拆 15；旧 1:1 废除。
- 科技树：11 节点（T1 5 / T2 5 / T3 1）；T2 auto-pry 30 / auto-unwrap 50 / auto-export 76 / double 40 / free-taste 60；T3 detector 80；C2 156；旧 T2 机械/旧 T3 删除。
- 自动线：真实库存三阶段（搬箱/拆糖/送窗口），同一时间 1 箱，按块事务，玩家可抢，金券保护；save v6；jobs/reservations；事件。
- 布局：桌 8.4→7.4 m；东墙只留窗口 + 短带 6.3–7.5，删除墙外巷道；托盘拖到短带倾倒回位；黑渐变蒙版。
- 修复：手部 wrapped/bare 两网格、开壳 woodCrate 贴图/内衬、label 同步晃动、巧克力箱铰链/内衬/60 块、空箱 0.5 s 淡出、左键长按倒箱/右键拿回桌箱。
- C3：探测器定位浅层金券（HUD 方位/NEAR/FAR）或清完 50 箱最后一箱；金券金色糖纸巧克力条、揭示暂停+0.35x/0.7s 慢动作、左键夺取。
- 最终 build：`game/the-golden-wrapper.html` **1,396,815 B / sha256 `d48e52b9130dcc626f14cbbf878ce29eb06d5e0452bd4a800adff938ce13d0a4`**；预算 1,400,000 B（用户 2026-11-01 批准）；单 inline script/0 external。
- 浏览器无关门禁：check_copy OK；core 634/0；select 134/0；automation 339/0；interaction 132/132；scene_probe 232/232；e2e static 37/0/0；`node --check`/`py_compile` 干净。
- 平衡：lower-bound efficient 1000×3：normal p50 3:46.1/p95 3:47.3；slow 5:20.4/5:22.4；fast 3:03.0/3:03.9；100% 完成；全清 slow 2.93 h / normal 2.91 h / fast 2.89 h（2.8–3.3 h 内）。**4–6 分钟 band 未达成/未证明**；tray-min normal 4:05 但 fast 3:17；未改冻结成本，未伪造 PASS。
- 未做：Chrome/Edge 运行验收 HELD；真人 5 局、教室 fps、M4、M1/M2 手工修改；本轮不打 tag。

## 11. v0.7.5 变更摘要（历史）

- 世界：东墙短传送带删除；铁窗框/窗扇/窗洞代理成为直接回收目标（内部 `conveyor`/`kind:"window"`），窗口嘴 (7.21,1.35,0.60)；无短带碰撞、无墙外模型。
- 托盘：右键拿起为相机右下**手托姿态**（260 ms 抬起、连续跟随、轻摆）；铁窗释放=倾倒并回桌位；桌面释放=放回；其他=连续还原；快速点按保留旧放/拿语义；倾倒从实际盘沿出发。
- 开箱/箱：开壳无顶/无挡视线内衬，**8 个 0.40 缩放箱体 4×2 展示全部可读**；320 ms 开壳沉降 + 木板抛飞；巧克力箱改开顶托盘 + 后铰链盖；糖块从盘内实际位置飞出；空箱 0.5 s 侧倒淡出。
- 金券：总在桌面安全点 (2.0,0.2) **箱外**出现，380 ms 升起/放大 + 暖光；`insideContainer:false`。
- 魔法：删除魔法手；光点 + 载体模型（迷你箱/带纸糖/裸糖），阶段 1 悬浮箱、阶段 2 拆纸→裸糖、阶段 3 送窗；2/3 并行载体池；光点大小/亮度/尾迹细化。
- 最终 build：`game/the-golden-wrapper.html` **1,446,840 B / sha256 `13f538cc12450968a3cdd1c13ef9cae05aaca2f9263aff29f471f5d982ef63f2`**；24,249 lines；v0.7.5 时预算 1,450,000 B（用户 2026-11-01 为本轮批准）；1 inline script/0 external。
- 检查点后预算变更：用户 2026-11-01 把项目单文件预算提高到 **5,000,000 B**（v0.7.6 使用；见 docs/18）。
- 浏览器无关门禁：check_copy OK；core 634/0；select 134/0；automation 339/0；interaction **186/186（23 groups）**；scene_probe **469/469（21 groups）**；e2e static **45/0/0**；`node --check`/`py_compile` 干净。
- 平衡沿用 v0.7.4 的 lower-bound 数据：**4–6 分钟 band 未达成/未证明**；未改冻结成本，未伪造 PASS。
- 检查点：用户 2026-11-01 要求保存 **`v0.7.5-checkpoint`**（阶段性检查点，非 release/acceptance tag）；下一轮提示词 [docs/18](18-next-conversation-prompt-v0.7.6.md)。
- 未做：Chrome/Edge 运行验收 HELD；真人 5 局、教室 fps、M4、M1/M2 手工修改；不宣布最终完成。

## 12. v0.7.6 变更摘要（历史）

- 世界/rig：板条箱 **1.20×0.82×0.50**、内部 1.156×0.768×0.456；开箱按 **2×2×2** 摆 8 个全尺寸箱（0.572×0.378×0.222 含盖）；开箱完整框架 + 拆下前板/顶盖实体落在堆脚；闭合箱角木/压条；`priedPanelRestsOnFloor/Settled`；空箱 200 ms 塌缩 + 500 ms ghost 淡出；箱堆 7.26×3.31×2.04 m。
- **winding 根因**：`addQuad` 三角形顺序 `[a,b,c,a,c,d]` 与法线反向，FrontSide 在浏览器剔除所有自定义面（“少面/透视”根因）；改为 `[a,c,b,a,d,c]`，修复 418 三角形（openShell 132 / crateBoxProp 120 / crateTrim 96 / tableBoxTray 60 / tableBoxLiner 10）；`scene_probe` 永久断言。
- 托盘：容量 **72**，视觉 6×4×3（0.182/0.099/0.033），HUD /72，VISIBLE_CHOCO_CAP 870；72 块分批 12 在飞倾倒。
- 裸糖自动进托盘：`GW.core.autoDepositHeldBare`（拆糖/裸堆拿起/补买托盘触发；托盘→手→窗口保留；满/锁留手；不 +FOIL；golden 防御）。
- 探测器：桌上固定 prop，空手右键拿起（相机右下 (0.28,−0.12,−0.73)，完整表盘+指针实时指向），再右键任意位置放回；手持右键其它目标先收起；HUD `DETECTOR · 箭头 · NEAR/FAR`；暂停/失焦/CONTINUE 回桌；不写存档、不占手容量。
- 金券：修复 `clonedMaterial` numeric emissive → THREE.Color（原先 NaN uniform → 浏览器发黑）；goldWrapper emissive 0xffc24a×0.35、提亮 goldFoil、细亮边（EdgesGeometry additive）、主体 0.19×0.034×0.10。
- 规则：select `crate-box` 用 rig 物理槽 presence（`isCrateBoxPresent`）替代 `count > boxIndex`；生产禁用 through-shell lookahead（`ctx.shellLookahead:false`）；save v6/21 字段不变。
- 最终 build：`game/the-golden-wrapper.html` **1,502,397 B / 25,910 lines / sha256 `2f32f94c15da33ddc6aef7d4e01909b005a3328dde4bc9b2b3101fca756a9dfc`**；1 inline script/0 external；预算 5,000,000 B（不压缩）。
- 浏览器无关门禁：check_copy OK；core **655/0（27）**；select **163/0（9）**；automation **339/0（13）**；interaction **300/300（25）**；scene_probe **728/728（26）**；e2e static **49/0/0**；`node --check`/`py_compile` 干净。
- 平衡：下界 1000×3 **band PASS**（normal 4:24.5/4:25.9、slow 5:50.3/5:52.5、fast 3:30.7/3:31.6、100%、全清 2.90–2.94 h；fast 余量 0.68 s）；比 v0.7.5 更慢是冻结模拟器托盘批处理伪影；**非真人 5 局**，未改成本。
- 检查点：**`v0.7.6-checkpoint`**（阶段性，非 release/acceptance tag）。
- 未做：Chrome/Edge 运行验收 HELD；真人 5 局、教室 fps、M4、M1/M2 手工修改；不宣布最终完成。

## 13. v0.7.7 变更摘要（当前）

- 用户需求（2026-11-01，v0.7.6 交付后）：① 自动线从箱里拆巧克力时“能透视箱子看见未拆封巧克力”；② 金券“从哪里开出来就放在哪里，自动化开出来就放在巧克力堆上面，手动开出来就做个动画放到桌上”。用户追问回答：自动线“直接像手动操作一样自动倒出巧克力堆，然后从堆上拿巧克力拆开，播放拆的动画，类似一个隐身的玩家站在桌子上”；金券“保持暂停保护，只改手动金券动画”“改成手动拆出来，放到面前查看，金光一闪，结算画面”。
- 规则/自动线：新 `GW.core.autoUnwrapStackPiece`（wrapped 堆逐块拆、goldenBit 拒绝零变更、输出=原箱位裸堆合并→新裸堆→托盘→outputFull 零变更、+1 FOIL、不动 manual 计数、守恒、emit `autoUnwrapPiece{from:堆顶}`）；阶段 2 改为 `pour`（手动同一 `core.pourBox`，waitMs=pourMs/sugarActionMult）→ `unwrap`（380 ms/块），job `{stage:2,slot,phase,stackId,waitMs}` 持久化/旧 job 兼容；带金箱/堆永不倒/拆；裸输出堆占箱位时禁止放箱；unwarp 按 slot 每 tick 重解析堆索引。
- 表现：删除 `updateAutoUnwrapBox` 开盖+箱内 60 块展示；boot 收 `autoPourBox` 调 `rig.pourBox` 播手动倒箱动画；magic 拆糖载体从堆顶（event.from）升起；自动箱在倒箱前闭合、箱内容不可见。金券揭示后 rig 相机空间 (0,−0.02,−0.55) 面前查看（380 ms 升起/跟随），boot `goldenViewMs=1500` 自动 `claimGolden` → `goldenClaimed` → 结算，claim 时金光闪；查看期间左键可提前结算；CONTINUE/DEMO 同流程。
- 新 tuning `goldenViewMs=1500`；copy `prompt.goldenFound`；save v6/21 顶层字段不变；无新存档字段。
- 最终 build：`game/the-golden-wrapper.html` **1,533,285 B / 26,833 lines / sha256 `373fd0851b1592f66e968bece048e291fc39347288c2cee14d0dfe32d75c8b21`**；1 inline script/0 external；预算 5,000,000 B（不压缩）；比 v0.7.6 +30,888 B。
- 浏览器无关门禁：check_copy OK；core **685/0（28）**；select **163/0（9）**；automation **369/0（13）**；interaction **335/335（25）**；scene_probe **837/837（26）**；e2e static **51/0/0**；`node --check`/`py_compile` 干净。
- 平衡：下界 1000×3 **band PASS**（normal 4:25.2/4:26.6、slow 5:50.0/5:52.2、fast 3:32.0/3:32.9、100%、全清 3.06–3.10 h；fast 余量 2.0 s）；自动每箱 +1.4 s 倒箱、金券 retrieval 去掉 step/aim；**非真人 5 局**，未改成本。
- 检查点：**`v0.7.7-checkpoint`**（阶段性，非 release/acceptance tag）。
- 未做：Chrome/Edge 运行验收 HELD；真人 5 局、教室 fps、M4、M1/M2 手工修改；不宣布最终完成。

## 14. v0.7.8 规划（未实现；2026-11-30 讨论）

- 用户需求：① 建模优化，桌下支撑结构不合理；墙面“部分像砖块方块、大部分是木屋质感条状堆叠”，统一成更合理建模；② 另作手机版适配，分支 `game/the-golden-wrapper-mobile.html`，内容相同但禁用键盘鼠标，改为按钮/滑动/点按长按。
- 讨论拍板：手机=左下虚拟摇杆 + 右侧滑动看视角 + 右下 WORK/USE 两个大按钮（点按=短按、按住=长按；托盘按住 USE + 另一拇指滑动瞄准）；横屏 + 竖屏旋转提示 + 标题/暂停全屏按钮。墙面=全木条板墙（竖向企口板通高 + 明露木柱/横梁/踢脚线，去砖纹，钢柱/铁窗保留）。桌子=钢结构 H 架/6 腿 + 长围裙 + 两道下撑 + 斜撑 + 底脚板（桌面尺寸/topY/碰撞不变）。
- 本轮只讨论 + 写提示词 + 保存检查点记录；**未改代码/未构建/未启动浏览器/未连接真机**。
- 完整规格见 [docs/21-next-conversation-prompt-v0.7.8.md](21-next-conversation-prompt-v0.7.8.md)。

## 15. v0.7.8 变更摘要（当前）

- 建模：墙面删除 brick painter/纹理/材质，新增 `wallPlanks`（512×512，10 竖向板/2 m tile → 0.20 m 板宽，暖中棕/木纹/节疤/板缝/钉头）；`wallMaterial` 保留 10 段墙连续 UV。新增 1 个 `roomTimber` InstancedMesh（woodDark，27 实例 = 17 柱/4 顶圈梁/6 踢脚，1 draw call/324 tris，raycast no-op，无 collider/light/interactable）；柱避开窗/科技板/portal/门/告示板/8 钢柱，梁可搭钢柱、踢脚过钢柱背。桌面顶部/woodTable/TABLE_RECT/5 槽位/托盘/pile 不变；`tableSteel` 扩为 38 实例（2 长+2 端包边、6 腿、6 底脚、2 围裙、3 上横梁、3 低位横撑、2 长下撑、12 斜撑），同 1 mesh/1 draw call/456 tris，所有 AABB 在 footprint，无新 collider/pick。
- 手机：新增 `game/the-golden-wrapper-mobile.html`（同源 core/world/规则/存档/挑战）；`input/input.js` 不打包，新增 `src/input/touch.js`（仅 pointerType==="touch"，无键盘/鼠标/pointer-lock；摇杆/右侧滑动/WORK/USE/暂停/全屏/横屏）；`src/shell-mobile.html` + `copy-mobile.json` + `tuning-mobile.json` 深合并；`boot.js` MOBILE 分支（pause/resume/interruptHolds、竖屏暂停、body class）。桌面键鼠体验、无游戏内按钮不变。
- 新 QA：`getSceneQA().version="v0.7.8"`、`room.modeling`、`table.base`；scene_probe 新增 `room_modeling` 97 / `table_base` 103（总 1037/1037，28 groups；原 837 项不削弱）。e2e_v07 双产物 static（桌面 54 + 手机 21）、`check_copy.py --mobile`、`mobile_test.py` + Node harness 400/400、soft_render 新增 `wall-corner`/`table-under`（结构证据，不是视觉验收）。
- 最终 build：桌面 **1,554,809 B / 27,527 lines / sha256 `a021150bc02b1067ca484e59509893006913116dffdf5e982619b733f67d5833`**；手机 **1,583,111 B / 28,352 lines / sha256 `4186179658a9d7377c5670f528c72b14f0aeb1b6bd1fec2f76f87d9acc89b0ac`**；各自 1 inline script/0 external；预算 5,000,000 B（不压缩）。
- 门禁：check_copy 桌面/手机 OK；core 685/0、select 163/0、automation 369/0、interaction 335/335、scene_probe 1037/1037、e2e static 54+21、mobile harness 400/400；`node --check`/`py_compile` 干净。
- 2026-12-05 验收后修复：`wallMaterial` map 设 `RepeatWrapping`（消除第一轮截图中的空白墙面）；手机底部控件 `100dvh`/边距、`touch.js` document 级坐标兜底、手机 blur 900 ms 防误暂停；随后按用户要求把按钮改为 **WORK / USE** 与 **PICK UP / PUT DOWN**，暂停页新增 **LOOK SENSITIVITY** 滑杆（0.0012–0.008，独立设置 key）。build 重新冻结（同上）；仍 HELD。
- 平衡：下界 1000×3 band PASS（normal 4:25/4:26、slow 5:52、fast 3:32、100%、全清 3.06–3.10 h）；规则未改。
- 检查点：**`v0.7.8-checkpoint`**（阶段性，非 release/acceptance tag）。
- 未做：Chrome/Edge 运行验收 HELD、手机真机验收 HELD、真人 5 局、教室 fps、M4、M1/M2 手工修改；不宣布最终完成。soft_render 颜色/纹理观感与真实游戏不一致（用户确认），仅结构证据。

