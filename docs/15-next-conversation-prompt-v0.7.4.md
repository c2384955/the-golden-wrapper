# 下一对话开始提示词 — v0.7.4 魔法自动化 / 2 糖纸经济 / 探测器通关 / 箱子与手部修复

版本 v0.7.4-prompt · 2026-11-01 · 状态：**已执行；计划已批准，实现合同见 [docs/16-v0.7.4-contract.md](16-v0.7.4-contract.md)（浏览器验收 HELD，不 tag）**

> **执行时用户决定（2026-11-01）**：本轮不 gzip/不压缩；单文件预算从 1,250,000 B 提高到 **1,400,000 B**。最终 build 1,396,815 B。下文 §6 的“若超 1,250,000 B 停下报告”按此决定执行。

> 用法：新对话 → 计划模式 → 把下面「提示词正文」整段复制发送。
> 当前检查点：tag **`v0.7.3-checkpoint`**，commit `26122c9`，build `game/the-golden-wrapper.html` **1,234,597 B / sha256 `bf41db00ddcd58b783d06eabee7236c114e6f8d66fb2f09c21e1e3eae813e10c`**。
> 上一轮状态：代码/静态完成；Chrome/Edge 运行验收 **HELD**；真人 5 局、教室 fps、M4、M1/M2 手工修改未做。**不宣布最终完成、不 tag。**
> 浏览器安全红线：**不新建 profile、不用 `--user-data-dir` 反复启动、不触发 Windows 登录/密码/自动登录**。默认不启动浏览器；只允许用户手动打开，或用户明确授权一个既有/持久 profile。

---

## 提示词正文（从这里开始复制）

# 任务：EAP AI Foundations《The Golden Wrapper》v0.7.4 — 魔法自动化、2 糖纸经济、探测器通关、短传送带窗口、箱子与手部修复

你是这个项目的 Lead 工程师。工作目录：`C:\Users\Chace IV\OneDrive\桌面\EAP Project`（Windows，OneDrive）。仓库 `main` 分支。**token、工具调用、时间均无限制**；请做详细调试、逐项对齐需求、真实验证，不要为了省时间走捷径或凭猜测改代码。

当前检查点：tag `v0.7.3-checkpoint`（commit `26122c9`），build `game/the-golden-wrapper.html` 1,234,597 B / sha256 `bf41db00…`。最近稳定 tag：`v0.4-vertical-slice` → `v0.5-tech-tree` → `v0.6-inspection`；上一检查点 `v0.7.1-checkpoint`。M1–M3 历史验收保留；M4 仍暂停/未完成；真人 5 局、教室 fps、M1/M2 手工修改仍未做（不得代填/声称）。**本轮不宣布最终完成，不 tag。**

## 0. 先只读探索并计划，不要直接改代码

1. 先读：`docs/14-v0.7.3-contract.md`（当前合同）、`docs/03-gdd.md`、`docs/02-standards.md`、`docs/06-v0.7-revision-backlog.md`、`docs/13-history.md`；`src/` 当前实现；`tools/` 全部门禁。
2. 复现/确认本轮 3 个 bug 与 7 个设计变更在当前 build 的具体位置（见 §2–§8）。
3. 给出可执行计划：新布局尺寸/碰撞、短传送带/托盘动画、2 糖纸经济与 C1/C2/C3 重算、自动化状态机/存档、T2/T3 节点成本、金券/探测器机制、测试/平衡目标、写作用域、工期。
4. 用户批准后再建 `docs/16-v0.7.4-contract.md`、分配 Agent Teams、改代码。**不要在计划阶段改 src/game/docs。**

## 1. 不可变约束

- 单文件 HTML；three.js r158 构建时内联；运行时零网络；3D 第一人称硬性；无 2D/物理引擎/跳跃/重力/实时阴影/后处理/PBR/外部素材/CDN；英式拼写。
- 无游戏内按钮；科技板是实体板；Sugar Rush 120s；三层挑战；F1–F5 + credits 一字不差。
- 自动化新视觉用**魔法/浮空/光轨/粒子**，不新增机械臂/机器人；不要引入外部模型。
- **浏览器安全**：不得新建浏览器 profile、不得用 `--user-data-dir` 反复启动、不得触发 Windows 登录/密码提示/自动登录。Chrome/Edge 验证只用用户手动打开，或用户明确授权**一个既有/持久 profile**；默认不启动浏览器。此前新 profile 已导致用户账号被锁，这是硬性红线。
- 不提交 `.tmp`/截图/临时报告/构建缓存；不伪造测试/验收/演出信息；人工项缺失就如实留白。
- 写作用域不重叠；Lead 负责构建、集成、测试、git、文档、prompt log；组员不 commit、不写 `game/`/`docs/`。

## 2. 已确认的 v0.7.4 设计（用户 2026-11-01 已拍板）

### 2.1 糖纸与挑战

- 拆开 1 块巧克力：**+1 FOIL**。
- 送进回收窗口 1 块裸巧克力：**再 +1 FOIL**。
- 基础收益：**2 FOIL/块**；旧“1 巧克力 = 1 FOIL”不变量正式废除，文档/UI/测试全部改。
- C1 `First Shift` 改为 **“手动拆开 15 块”**，不再要求送走 15 块；计数用新的 `manualUnwrapped` / `chocolatesUnwrapped`，不能再用 `chocolatesRecycled`。
- 双糖纸科技节点：手动拆开 **+2 FOIL**（与送走合计 **3/块**）；只影响手动，不影响自动拆糖。
- 无冷却吃科技节点：随时吃、刷新/延长 Sugar Rush 120s、每次 **+0.5 FOIL**；吃仍消耗 1 块裸巧克力。
- C1 必须手动完成；T2 仍在 C1 后解锁，自动化不能代做 C1。
- C2 `Automate the Line` 只要求 **3 个自动化节点**（auto-pry / auto-unwrap / auto-export）；C2 最低 **30+50+76 = 156**。
- 旧“自动化按秒产 FOIL”彻底删除；FOIL 只在拆开/到窗口的动画节点结算。

### 2.2 桌子、窗口、托盘

- **桌子左侧砍短**（面朝主窗时屏幕左边/世界 +x）：8.4m → **7.4m**；rect `x[-3.3,4.1]`、中心 `(0.4,0.6)`、顶 0.95。5 个箱位仍 `x=-2.65,-1.60,-0.55,0.50,1.55,z=0.95`；托盘 home 仍 `(3.35,0.45)`，容量 24。
- 东墙只保留工业回收窗口：开口约 **1.2(z)×0.95(y)**，中心 `x=7.49,y=1.45,z=0.60`；**删除墙外服务巷道/室外模型**。
- 窗口处只加**一小段传送带**：`x[6.3,7.5]`、z 宽 0.56、顶 y≈0.98；不要从桌子拉到墙的 2.4m 长皮带；桌子和短传送带之间留 **约 2.2m 可通行空间**。
- 短传送带默认可见；窗口关闭时与墙齐平/只看到短传送带；打开时只看到窗口内部短皮带 + **黑色渐变蒙版**，表示送往仓库外；玩家绝不能看到仓库外建模/错误模型。
- 托盘拖拽范围扩展为「桌面 rect + 短传送带 rect」；托盘拖到短传送带上松开，触发**倾倒进窗口**动画，窗口打开，倒完自动回到拖动前的桌位。空托盘不播放倾倒/不结算。
- 玩家也可以把裸巧克力直接放到短传送带/窗口（右键），每块 +1；带纸巧克力必须先拆。
- 主窗仍是北墙唯一观景窗；箱堆/门/科技板/事实板不动；出生点仍 `(0.9,-1.9)` yaw π。工作三角改到桌中段，具体由计划确认。

### 2.3 箱子与手部 bug

- **bug a**：未解锁托盘时，拆开的巧克力仍显示糖纸建模。根因是手部只有一个 wrapped InstancedMesh，裸状态只染色。改成 **wrapped/bare 两个手部网格**；裸的用 CHOCO 几何 + `chocolate` 材质；`target:"hand"` 时立即切换；托盘/飞行视觉同样用正确裸几何/材质。QA 断言 `getHandState().wrapped` 与可见网格。
- **bug b**：开箱后三面白 + 面向玩家灰色贴图。优先检查 `repeatedTexture("wood")` 的键错误（materials 里是 `woodCrate`）；开壳统一用同一木纹/UV，内衬深木色；开壳时彻底隐藏 closed crate + label；灰色残留要定位并去掉。开壳不能出现白面/灰块。
- **aesthetic 1**：无撬棍晃动时木板 label 闪烁。`rattlePanelVisual` 现在只晃 crateMesh，不晃 crateLabelMesh；让 label 同步晃/绑定到木板，或晃动期间隐藏、结束恢复；不能闪烁。
- **aesthetic 2**：巧克力箱打开建模/动画奇怪。重建巧克力箱：后缘铰链盖、内衬托盘、60 块分层；倒箱绕前底边倾倒、盖子绕后缘打开、空箱侧倒；不能穿桌/漂浮/分离。若用户指的是板条箱开壳，则和 bug b 一起重建。
- **aesthetic 3**：见 §2.2 的窗口/托盘方案；删除墙外巷道、桌尾长皮带、长滚筒。
- **aesthetic 4**：倒完巧克力的空箱立即虚化消失。倒箱动画结束 **0.4–0.6s** 淡出并移除空箱/occluder，不再等堆空；堆的拾取由 `table-stack` 代理负责。
- **operation 5**：倒箱改 **左键长按 700ms 读条 + 1.4s 倒箱**；右键改为把桌面关闭箱拿回手上；手上有带纸巧克力且瞄桌箱时，**倒箱优先**；短按不执行其他动作。

## 3. 魔法自动化（核心重写）

### 3.1 节点与科技树（11 节点）

T1 不变（5）：Crowbar 12、Recycle Tray 12、Stack I 18、Stack II 45、Stack III 90（容量 2/4/6）。

T2 改为 5 节点：

| ID | 名称 | 成本 | 前置 | 效果 |
|---|---|---|---|---|
| `t2-auto-pry` | Haunted Hands | 30 | — | 自动掀暴露板条箱 + 搬 1 箱到桌面空槽 |
| `t2-auto-unwrap` | Whisper Peel | 50 | auto-pry | 自动倒出 + 逐块拆糖；拆开时 +1 FOIL/块 |
| `t2-auto-export` | Night Chute | 76 | auto-unwrap | 自动把裸巧克力送到窗口；到窗口 +1 FOIL/块 |
| `t2-double` | Double Wrapper | 40 | — | 手动拆开 +2 FOIL（不影响自动） |
| `t2-free-taste` | Free Taste | 60 | — | 随时吃、刷新 Sugar Rush 120s、每次 +0.5 FOIL |

T3 只留 **1 个**：

| ID | 名称 | 成本 | 前置 | 效果 |
|---|---|---|---|---|
| `t3-detector` | Foil Detector | 80 | —（C2 后解锁） | 桌上手持探测器；买后生成浅层金券；准星看它显示大致方位 |

- C2 只要求前 3 个自动化节点；C2 最低 **156**；总节点 **11**。
- 双糖纸/无冷却吃是科技节点，不是白送；C1 后解锁（unlockChallenge 2）。
- 旧 T2 `conveyor/winder/chute/pulley/secondline`、旧 T3 4 个探测器节点全部删除。
- 旧 `autoRates/autoMultipliers/checkPiecesPerSec/magnetCheckPiecesPerSec/golden` 概率/guard 全部删除或改写。
- 成本/前置是暂定冻结值；如果 balance 证明必须调整，先给用户数据与建议，不擅自改。

### 3.2 自动化流水线

- **消耗真实库存，且与玩家使用同一批对象**：暴露板条箱 → 箱子 → 60 块巧克力 → 裸巧克力 → 窗口；不能有自动专用虚拟库存。
- 同一时间 **1 个箱子** 在流水线上；每箱约 **25–30s**；峰值 **2–3 块/s**；全自动平均约 2 块/s。
- 阶段 1：选一个暴露、未开/可取的板条箱，魔法手掀板并搬 1 箱到桌面空槽。没有空槽/没有箱时暂停；自动撬开**不计入** `cratesOpened`（仍只统计手动清空的板条箱），但会更新 `pile/openCrates` 与暴露规则；自动清空计入 `cratesCleared`。
- 阶段 2：取一个桌面箱（优先自动箱，也可玩家箱），箱浮起倾倒，逐块拆糖；每块完成时：该箱 `chocolates` 减 1、裸堆/托盘 +1、**+1 FOIL**。箱子减到 0 才移除；输出满时暂停。
- 阶段 3：从裸桌面堆/托盘逐块送进窗口；每块到达窗口时：堆位/托盘 -1、**+1 FOIL**、窗口开/短皮带转/黑渐变。没有裸堆/托盘时暂停。
- **玩家可以抢**：自动任务正在处理的堆/箱/托盘，玩家可交互；自动任务在安全边界取消，**已处理**的巧克力/FOIL 保持，**未处理**的已取出物原样退回（同堆/手），不重复、不吞物品；动画安全中断。
- **金券保护**：`golden` 出现/被拆出时，自动线暂停/跳过；金券停在浅层可拾取，玩家左键夺取；自动回收绝不能把金券送走。
- 自动任务保存：阶段完成时原子提交；动画中保存/CONTINUE 从最后提交状态重启，不重复结算；取消/失败可恢复。
- 渲染：魔法浮空手/光球、箱子浮起、巧克力光轨/粒子；删除现有机械传送带/缠绕机/滑槽/滑轮/第二线建模；用 1–2 个 InstancedMesh/池，活跃飞行块 ≤8–12；不允许 60 个独立 mesh。
- 性能：自动线不能拖垮 60fps；所有动画脚本化，无物理引擎。

### 3.3 存档与事务（save v6）

- 新增 `manualUnwrapped` / `chocolatesUnwrapped`、`chocolatesExported`、`cratesCleared`、`golden`、`automation`。
- `table` 箱和 `stacks` 堆可带 `auto:true` 标记；旧存档迁移默认 `false`。
- 自动线**按块提交**：阶段 2 每拆 1 块就提交箱剩余/裸堆/FOIL；阶段 3 每到达 1 块就提交堆位/FOIL；动画中保存/CONTINUE 不丢库存、不重复结算。
- 阶段 1 在搬箱完成时原子提交箱/槽；动画中保存则读档重启动画，不改变库存。
- 运行中的自动 job 不必逐帧存盘；读档时从**最后已提交状态**重启，重新选资源；不能重复加 FOIL。
- `SAVE_VERSION=6`，accept 1–6；DEMO v6；24,000 守恒。
- v5→v6 迁移：旧 `t2-conveyor→t2-auto-pry`、`winder→auto-unwrap`、`chute→auto-export`；`pulley/secondline` 删除（退款或丢弃，计划中定）；旧 T3 4 节点删除，若已有任一则补 `t3-detector` 或按成本退 FOIL；`manualUnwrapped` 从旧 C1 进度/`chocolatesRecycled` 合理映射；`chocolatesExported` 保留旧回收计数；旧 `huntPieces/huntGolden` 删除，C3 映射为 lastBox/detector 状态；旧 C2/C3 进度不能卡死。
- 结算/事件：`unwrap`、`export`、`autoPryDone`、`autoUnwrapPiece`、`autoExportPiece`、`autoPaused`、`goldenSpawn`、`goldenClaimed` 等，boot 保存/横幅/金券处理同步。

### 3.4 C1/C2/C3 与平衡

- C1：手动拆 15 块（T2 未解锁）；拆开 +1、送走 +1；双糖纸节点 C1 后才可买。
- C2：买齐 3 个自动节点，最低 156；C2 完成后自动线继续跑。
- C3：买探测器（80）→ 浅层带金糖纸巧克力；不买 → 50 板条箱全清（24,000 块）后最后一箱。无 RNG。
- 新目标：**normal 中位数 4–6 分钟**（不是 3–5，也不是旧 5:20）；具体 band 由 `balance_sim` 给数据后冻结，至少 normal p50 4:00–6:00、p95 ≤6:30、slow p95 ≤7:30、fast p50 ≥3:30、100% 完成。若达不到，先给用户数据，不伪造。
- 全清路线 25–30s/箱 ×400 ≈ **2.8–3.3 小时**，只作为完成主义备选；文档明确写，不纳入 4–6 分钟 band。
- 旧 1:1、旧 autoRates、旧 C2“三机器”文案全部改；docs/03、14、02、README、prompt 记录同步。

## 4. 金券 / 探测器 / C3

### 4.1 两条 C3 路线

- **探测器路线（正常）**：
  - T3 买 `t3-detector` 80；桌上出现一个手持探测器（黄铜壳 + 玻璃表盘/指针，固定位置、不可拖拽）。
  - 买后立即在一个**已开封板条箱的前排/上层**生成**一个带金糖纸的巧克力**；若场上没有已开封箱，延迟到下一次开箱时生成；始终只一个。
  - 准星看探测器时 HUD 显示大致方位箭头 + NEAR/FAR；不给精确点位；不新增按钮。
  - 金券巧克力在浅层，玩家或自动线都能拆；拆开先给普通 FOIL（1/2）再揭示。
- **无探测器路线（完成主义）**：
  - 50 个板条箱全部清空（24,000 块处理完）后，最后一箱生成金券；玩家/自动线打开最后一箱时揭示。
  - 自动线 25–30s/箱 ×400 约 2.8–3.3 小时；文档明确写“完成主义备选，不是正常通关”。
  - C3 HUD 必须提示“买探测器定位 / 或全清 50 箱”，避免玩家不知道。

### 4.2 金券揭示/暂停/慢动作

- 金券出现/被拆出时：
  - 自动线暂停；
  - 全局动画 0.35x 慢动作 0.6–0.8s（只缩放世界表现/动画，不缩放输入、存档、计时；如要全局时间缩放需另定）；
  - 暖金微粒 + 柔光，不用强光柱；
  - 玩家仍可移动/拾取；自动线保持暂停；只有玩家左键夺取才结束。
- 金券不能被自动回收送走；自动阶段 2/3 必须识别并让路。
- 玩家抢自动任务时若已接近金券，自动不得先吞；安全边界处理。
- 存档：`golden` 记录 hidden/revealed/claimed、模式、crate/stack/box 位置、来源；CONTINUE 恢复；不重复生成；若已揭示，保持可拾取。
- 暂停菜单/Esc/失焦：金券状态不丢；恢复后仍可拿。

### 4.3 金券模型/光效

- 当前是拉长金块；改成**金色糖纸巧克力条**：真实巧克力条主体 + 两端拧结/压褶金箔 + 暖金 emissive + 柔和光晕；尺寸接近 0.18×0.032×0.095（可略放大），不要金块。
- 出现：短暂暖金闪光 + 少量金尘；自然光，不压暗全场。
- 夺取：全屏暖白金光一闪 + 径向粒子 + 短辉光 → 结局页。
- 探测器模型：小黄铜壳、玻璃表盘/指针、Canvas 表盘；准星看它时 HUD 方位。

## 5. 数据 v6

```js
{
  version: 6,
  started, foil, manualUnwrapped, chocolatesUnwrapped, chocolatesExported,
  cratesOpened, cratesCleared, nodes, challenge, elapsedMs, sugarRushMsLeft,
  pile: [8, ...], openCrates: [4,7],
  hand: [...], table: [...], stacks: [...], tray: null|{x,z,chocolates}, pry: {...},
  golden: null | {mode:"detector"|"lastBox", state:"hidden"|"revealed"|"claimed",
                  crate, stackId?, boxIndex?, x?, y?, z?, source?},
  automation: { jobs: [...], reservations: [...] }
}
```

- `manualUnwrapped`：C1 计数，只计手动拆开；`chocolatesUnwrapped` 可含自动。
- `chocolatesExported`：送窗口总数。
- `cratesCleared`：清空的板条箱数（手动+自动），用于无探测器路线；`cratesOpened` 仍只计手动清空的箱（ending 的 Crates 保持手动）。
- `golden`：唯一金券；hidden/revealed/claimed；位置固定；不重复。
- `automation`：阶段 job、目标 stack/box、已取出的缓冲、提交边界；保存时只提交完成状态，动画中重启，不重复扣/加。
- `totalChocolates` 守恒 24,000；金券巧克力是特殊对象，仍来自同一堆/箱，不能额外生成第二块。
- 迁移见 §3.3。

## 6. 测试/工具/验收

- `core_test.py`：save v6/迁移、C1 manualUnwrapped、2/3 FOIL、double、eat 0.5、自动按块事务/守恒、auto 锁/抢占/退回、金券保护/唯一性、C3 两路线、24,000 守恒、1000-op fuzz。
- `select_test.py`：detector、golden、短传送带、table-stack、AUTO 目标、无 empty-box 残留。
- `interaction_test.py`：左键长按倒箱、右键拿回、托盘拖到短传送带/倾倒回位、探测器瞄准、自动暂停/慢动作、玩家抢任务、金券点击、无全局锁、1 帧去重。
- `e2e_v07.py --static-only`：布局 7.4/短传送带、11 新节点、save v6、2 糖纸、无旧 autoRates/旧 T3/机械自动化、目标类型、体积预算；浏览器 suite 更新但 **HELD**，不运行。
- `balance_sim.py`：新经济 + 自动流水线，`--runs 1000` ×3 seeds；目标 4–6 分钟 band；全清 3h 单独报告。
- `check_copy.py`：11 节点、新文案、2 糖纸、C1 15 拆开、短传送带/窗口、预算。
- `node --check` 全源、`py_compile` 全工具、单文件/零网络/无外部素材/无物理引擎/无新 profile。
- 体积：当前 1,234,597 B，仅约 15.4 KB 余量；删旧 T2 机械视觉后再加魔法线。若超 1,250,000 B：先裁旧资源/注释/粒子，仍超则**停下来把精确超出量和选项交给用户**，不擅自改预算。
- 视觉 bug（a/b/1/2/3/4/5）必须真实复现再修；没有浏览器运行时，给出可手动验收的截图/清单，不伪造 PASS。
- 浏览器运行验收 **HELD**；用户手动打开或明确授权既有/持久 profile；不新建 profile；未通过不 tag。

## 7. 文档/流程

- 本轮先写 `docs/16-v0.7.4-contract.md`（冻结合同）；docs/14 标历史，docs/15 为本 prompt。
- 更新 `docs/03-gdd.md`（2 糖纸、自动线、table 7.4/短传送带、C1/C2/C3、探测器/金券）、`docs/02-standards.md`（测试/手动清单）、`docs/06`、`README.md`、`docs/01`、`docs/04` prompt log（下一条）、`docs/13` 历史摘要。
- 旧版 tag/checkpoint 保留；**不重写历史**。
- 新 build 生成后记录大小/sha256/commit；**不 tag、不宣布最终完成**，直到用户手动/授权 Chrome/Edge 验收通过。

## 8. 明确不要做

- 不重开 3D 第一人称/单文件/无按钮/Sugar Rush/三挑战；不用 2D 或砍 50 箱/24,000 退让。
- 不引入物理引擎/外部库/CDN/外部素材；不新增机械臂模型。
- 不创建新浏览器 profile、不触发 Windows 登录/密码/自动登录。
- 不伪造测试/验收/演出信息；不代填真人 5 局、教室 fps、M4、M1/M2 手工修改。
- 不把自动线做成“虚拟不扣库存”的假自动化（用户已选真实库存、同一堆）。
- 不在未复现前猜测 bug 原因；a/b/1/2 必须先看到实际画面/日志再修。

（提示词正文结束）

---

## 附：当前检查点核对

- 分支：`main`；tag `v0.7.3-checkpoint`（commit `26122c9`）；不是最终 release。
- build：1,234,597 B / sha256 `bf41db00ddcd58b783d06eabee7236c114e6f8d66fb2f09c21e1e3eae813e10c`。
- 浏览器无关门禁：check_copy OK；core 523/0；select 113/0；interaction 69/69；static 32/0；balance 1000×3 PASS（旧 156 经济，normal 5:15.6/slow 7:03.2/fast 4:07.0）；真实集成审计 43/43。
- 未做：Chrome/Edge 运行验收（HELD）、真人 5 局、教室 fps、M4、M1/M2 手工修改。
- v0.7.4 优化点尚未执行；下一轮从只读/计划开始，用户批准后才改代码。
