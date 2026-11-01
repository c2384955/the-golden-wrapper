# 游戏设计文档 — The Golden Wrapper（金色糖纸）

版本 **v0.7.5** · 2026-11-01 · 状态：**视觉/交互相位完成，代码/静态门禁全绿；检查点 `v0.7.5-checkpoint` 已保存；Chrome/Edge 运行验收 HELD**

对应作业：EAP AI Foundations — Winter Concert AI Project（产品选项：**Game**）
当前实现合同：[docs/17-v0.7.5-polish-contract.md](17-v0.7.5-polish-contract.md)；规则基础 [docs/16-v0.7.4-contract.md](16-v0.7.4-contract.md)。历史版本与旧验收见 [docs/13-history.md](13-history.md)。

> 最终 build：`game/the-golden-wrapper.html` **1,446,840 B / sha256 `13f538cc12450968a3cdd1c13ef9cae05aaca2f9263aff29f471f5d982ef63f2`**（v0.7.5 时预算 1,450,000 B；用户在检查点后把项目预算提高到 **5,000,000 B** 供 v0.7.6；不压缩/不 gzip）。
> 浏览器无关门禁：check_copy OK；core **634/0**；select **134/0**；automation **339/0**；interaction **186/186（23 groups）**；scene_probe **469/469（21 groups）**；`e2e_v07 --static-only` **45/0/0**；`node --check`/`py_compile` 干净。**Chrome/Edge 运行验收 HELD。**
> **平衡目标未达成**：lower-bound efficient policy normal p50 **3:46.1**、fast **3:03.0**（band 4:00–6:00 / fast ≥3:30）；normal p95、slow p95、100% 完成、全清 2.8–3.3 h 达标；未改冻结成本、未伪造 PASS。

---

## 0. 五分钟看懂

你是学校剧院仓库的夜班包装工，在 **15×10×5 m** 的仓库里，从靠西墙的 **50 个板条箱堆**掀板、取出 **8 个巧克力箱**，把箱子搬到 7.4 m 长桌，左键长按倒箱让 **60 块**（3×2×10）巧克力在桌面堆成一堆；右键拿起巧克力、长按左键拆糖纸，拆开 +1 FOIL；把裸巧克力送进东墙**铁窗**再 +1 FOIL，或用托盘一次倾倒。用 FOIL 在科技板上升级魔法自动线，最后用桌上的 **Foil Detector** 定位浅层金券（或清完 50 箱找最后一箱），拿到音乐会邀请函。

- 3D 第一人称、单文件、离线、无游戏内按钮、单货币 FOIL。
- **基础收益 2 FOIL/块**：拆开 +1、送窗口 +1；双糖纸节点让手动拆开 +2（合计 3/块）。
- 三个挑战：手动拆 15 块 → 买齐 3 个自动节点 → 找金券。
- 演出事实只有 F1–F5；英式拼写；原创视觉，不使用原著/电影角色与素材。
- **v0.7.5 视觉/交互相位**：短传送带删除、铁窗本体直选；右键托盘拿在手上、铁窗/桌面释放；板条箱打开后 8 箱全部可见；巧克力箱为开顶托盘 + 后铰链盖；金券总在桌面安全位箱外出现；魔法为光点 + 巧克力/箱模型载体，无魔法手。

## 1. 概念与目标

| 目标 | 落实 |
|---|---|
| 正常一局 4–6 分钟 | normal p50 4:00–6:00、p95 ≤6:30；slow p95 ≤7:30；fast p50 ≥3:30；v0.7.4 lower-bound normal 3:46、fast 3:03，**band 未证明**（见 §8） |
| 三个显式挑战 | 手动拆 15 → 3 个自动节点 → 探测器/最后一箱 |
| 玩家读到演出信息 | 标题页/事实板/结局页 F1–F5 |
| 巧克力工厂、雪夜、暖灯、金色 | 15×10×5 仓库、单主窗 3D 城市、东墙铁窗、暖灯/金箔/魔法光点载体 |
| 单 HTML、离线可分享 | three.js r158 内联、运行时零网络、当前项目预算 **≤5,000,000 B**（用户 2026-11-01 检查点后提高到 5 MB） |
| 原创、不抄电影 | 只用几何体与 Canvas 程序纹理 |

**明确不做**：2D 降级、多房间、跳跃/重力、物理引擎、实时阴影/后处理/PBR、外部素材/CDN、联网、音效文件、背包 UI、游戏内按钮、新浏览器 profile。

## 2. 核心循环

```text
掀板（无撬棍 4 下 / 有撬棍 1 下）
  → 右键拿箱（共享手容量 1/2/4/6）
  → 桌面放箱 → 左键长按 700 ms + 1.4 s 倒箱（60 块成堆）
  → 右键从堆里拿巧克力（最多手容量）
  → 长按左键 700 ms 拆整叠（+1/块；双糖纸 +2/块）
       ├─ 托盘已解锁且空位够 → 自动飞进托盘
       ├─ 无托盘 → 裸巧克力留在手上
       └─ 托盘满 → 拒绝并提示先送窗口
  → 右键托盘拿起（在手上）→ 瞄准东墙铁窗释放倾倒（+1/块）或裸巧克力右键铁窗（+1/块）
  → FOIL 买科技 → 3 个自动节点 → 魔法自动线
  → 买探测器定位浅层金券 / 或清完 50 箱 → 夺取金券 → 结局
```

- 自动化买齐后：Haunted Hands 搬箱 → Whisper Peel 逐块拆 → Night Chute 逐块送；拆/送各 +1，同一块合计 2。v0.7.5 视觉上表现为**光点 + 箱子/糖块模型载体**，不再画魔法手。
- 自动线真实扣库存；玩家可随时抢；金券出现时自动线暂停。

## 3. 世界与操作

### 3.1 平面（+x 右，+z 北；面向主窗时屏幕右 = 世界 -x）

```text
z=+5 北墙： [主窗 4.4×2.8 @x=-4.2]                    [科技板 2.4×1.6 @x=1.6]
x=-7.5 ┌──────────────────────────────────────────────────────────────┐ x=+7.5
       │ 50 箱堆 x[-7.25,-5.26] z[-3.60,+3.60] 高 2.99（屏幕右）        │
       │                                                              │
       │   ┌──────────────────────────────────────────┐   ┌────────┐  │
       │   │ 长桌 7.4×1.6，顶 0.95                     │   │ 东墙   │  │
       │   │ 箱位/倒箱堆（右）→ 工作区 → 托盘(3.35)    │   │ 铁窗   │  │
       │   └──────────────────────────────────────────┘   └───窗口─┘  │
       │   ● spawn (0.9,-1.9) yaw π                                    │
       │                                              [门 x=4.8, z=-5]  │
z=-5 ─ └──────────────────────────────────────────────────────────────┘  [事实板 x=6.4, z=-5]
```

- 房间 **15×10×5 m**；长桌 **7.4×1.6 m**，顶 y=0.95，中心 (0.4,0.6)，rect **x[-3.3,4.1]**、z[-0.2,1.4]。
- 5 个箱位/固定堆位：x=-2.65/-1.60/-0.55/0.50/1.55，箱 z=0.95、堆 z=0.45；数组顺序就是右→左流程顺序。
- 托盘 home (3.35,0.45)，1.14×0.44，容量 24；可拖到桌面任意有效位置。
- **东墙短传送带已删除**；回收目标是**铁窗本体**（窗框/窗扇/窗洞代理，内部类型仍叫 conveyor 以兼容）。东墙工业窗口开口 **1.2(z)×0.95(y)**，中心 **(7.49,1.45,0.60)**；窗口内有**黑色渐变蒙版**，**没有墙外巷道/室外模型**；托盘/裸巧克力发射点是窗口嘴 **(7.21,1.35,0.60)**。
- 主窗仍是北墙唯一观景窗（4.4×2.8 @x=-4.2,y=3.0）；门南墙 x=4.8，无玻璃/无门上方窗。
- 出生 (0.9,1.6,-1.9)，yaw π，pitch -0.06；工作三角 (1.8,-0.5) 可够到托盘/中段箱位；铁窗需向东走。
- 50 箱堆：6 列×4 排×4 层=50，整体 7.19(z)×2.99(y)×1.99(x)；r=0 最前/东，正面朝 +x；初始 18 暴露；空箱淡出露出后箱。**开壳后 8 个箱子以 4×2 缩小展示全部可读**。
- 只渲染可见部分：50 箱 1 InstancedMesh；≤50 开壳；≤400 箱内箱；桌面堆 wrapped/bare 两个 ≤780 实例网格；托盘 24；手 wrapped/bare 两个 ≤6；箱内 60（仅倒箱时）；隐藏 24,000 只存数据/位图。

### 3.2 操作

| 输入 | 作用 |
|---|---|
| 鼠标移动 | 只转视角；上下 ±80°；锁定后不受屏幕边缘限制；不做光标模拟/夹取 |
| W A S D | 行走 3.0 m/s；房间/桌/箱堆碰撞；不能跳 |
| **左键** | 掀板、买科技、夺金券、吃裸巧克力；**手上有带纸巧克力时：瞄桌箱→倒箱优先；其他→长按 700 ms 拆整叠**；短按不执行其他动作 |
| **右键** | 巧克力拿起/放下（整叠）、箱内拿箱、桌面放箱、**关闭桌箱拿回手上**、裸巧克力送铁窗、**按住托盘拿在手上；瞄铁窗或桌面松开** |
| 科技板 | 准星瞄节点 + 左键买；世界内无按钮 |
| 探测器 | 准星看探测器时 HUD 显示大致方位箭头 + NEAR/FAR；无按钮 |

- 交互距离 2.6 m；1 帧去重；无全局 busy；倒箱只锁该槽 1.4 s、撬板只锁该箱约 300 ms、拆糖不锁其他目标。
- 托盘倾倒/窗口/自动线动画均脚本化，无物理引擎。

## 4. 流程与状态

### 4.1 撬板/拿箱

- 暴露且未开、有箱的板条箱可掀板；无撬棍 4 下（每下 280 ms 晃动/灰尘），有撬棍 1 下；进度按箱存 save v6 `pry`。
- 右键箱内箱拿 1 箱；手容量共享（箱子/巧克力都占 1 槽）；右键桌面空箱位放 1 箱；空箱淡出后露出后箱。
- 自动 Haunted Hands 也会掀暴露箱/搬箱，但**不计 cratesOpened**；自动清空计入 `cratesCleared`。

### 4.2 倒箱/巧克力/堆叠

- 桌面关闭箱：左键长按 700 ms 读条 + 1.4 s 倾倒/盖开/60 块 6 波×10 落到堆；空箱 0.5 s 淡出释放视觉 occluder（槽位在堆清空前仍被 core 占用）。
- 右键桌面关闭箱：拿回手上（手满拒绝）；不直接倒箱。
- 桌面堆：5 个固定槽堆（倒箱产生）+ 最多 8 个散堆；每堆 60 位位图；10 层×6；拿走只留洞，不重排。
- 散堆：右键把手上整叠放到桌面任意有效位置；落点 0.4 m 内同状态堆合并，否则新建；最多 8 个；溢出/无空位提示不吞物品。
- 手上巧克力必须同状态（全带纸或全裸）；右键从堆里取最多手容量（优先取最上层）。
- 裸堆/托盘/飞行视觉用 **CHOCO 几何 + chocolate 材质**；带纸用 WRAP + wrappedChocolate；不再用一张 wrapped 网格染色裸块。
- 长按拆糖：托盘已解锁且空位≥整叠数量 → 普通裸块自动飞托盘；无托盘 → 裸块留手上；托盘满 → 拒绝；金券巧克力拆开后先给普通 FOIL 再揭示。
- 托盘：科技节点解锁；容量 24；右键拿起后**明显在手上**并连续跟随视角；瞄东墙铁窗松手 = 一次性倾倒全部裸块（+1/块）并回拖动前桌位；瞄桌面松手 = 放回桌面；空托盘不播/不结算；快速点按保留旧的放/拿裸块语义。
- 裸巧克力可直接右键铁窗，每块 +1 FOIL；带纸必须先拆。
- 巧克力箱为**开顶托盘 + 后铰链盖**：盖先开、糖块从盘内实际位置飞出，不穿盖/不穿桌；空箱 0.5 s 侧倒淡出。
- 吃：左键托盘/桌面裸堆 1 块 → Sugar Rush 120 s，动作 ×1.6、自动 ×1.25；无节点时期间不能再吃；Free Taste 节点可随时吃、刷新 120 s、+0.5 FOIL。

### 4.3 提示/HUD

- 提示：`PRY THE PANEL`、`TAKE CHOCOLATE BOX`、`HOLD LEFT TO POUR`、`TAKE THE BOX BACK`、`HOLD LEFT TO UNWRAP`、`DROP THE TRAY ON THE WINDOW`、`SEND TO THE WINDOW`、`TRAY EMPTY`、`EAT (+SUGAR RUSH)` / `EAT (+0.5 FOIL)`、`CLAIM THE GOLDEN WRAPPER`、`DETECTOR · ↖ · NEAR` 等，完整见 `src/copy.json`。
- HUD：左上 FOIL/IN HAND n/max/TRAY n/24/AUTO 状态；正上挑战；右上计时；准星旁一行提示；底部 Sugar Rush；准星单点 + 临时读条圆环。
- C1 进度 `manualUnwrapped/15`；C2 `n/3 AUTOMATIONS`；C3 提示“买探测器定位 / 或清 50 箱 / 瞄准探测器 / 夺取”。
- 科技板是 Canvas 纹理 + UV 命中，不为节点建按钮 mesh。

## 5. 科技树（11 节点）

### T1 · TOOLS

| ID | 名称 | 成本 | 前置 | 解锁 | 效果 |
|---|---|---|---|---|---|
| `t1-crowbar` | Crowbar | 12 | — | 1 | 一下撬开 |
| `t1-tray` | Recycle Tray | 12 | — | 1 | 解锁托盘 |
| `t1-stack1` | Stack I | 18 | — | 2 | 容量 2 |
| `t1-stack2` | Stack II | 45 | stack1 | 2 | 容量 4 |
| `t1-stack3` | Stack III | 90 | stack2 | 2 | 容量 6 |

### T2 · AUTOMATION（C1 后）

| ID | 名称 | 成本 | 前置 | 效果 |
|---|---|---|---|---|
| `t2-auto-pry` | Haunted Hands | 30 | — | 自动掀暴露箱 + 搬 1 箱到桌面空槽 |
| `t2-auto-unwrap` | Whisper Peel | 50 | auto-pry | 自动倒出 + 逐块拆糖，拆开 +1 FOIL |
| `t2-auto-export` | Night Chute | 76 | auto-unwrap | 自动送窗口，到达 +1 FOIL |
| `t2-double` | Double Wrapper | 40 | — | 手动拆开 +2 FOIL（合计 3/块） |
| `t2-free-taste` | Free Taste | 60 | — | 随时吃、刷新 120 s、+0.5 FOIL |

### T3 · DETECTOR（C2 后）

`t3-detector` 80：桌上黄铜探测器 + 玻璃表盘/指针；买后浅层金券；准星看它显示大致方位。

- C2 最低 = 30+50+76 = **156**；`challenge2Nodes` = 前 3 个自动节点。
- 旧 14 节点/旧 autoRates/旧 T3 全部删除。
- 成本/前置为冻结值；balance 若证明需改，先给用户数据与建议。

## 6. 三层挑战

| # | 名称 | 开放 | 完成 | 奖励 |
|---|---|---|---|---|
| 1 | First Shift | 开局 | **手动拆开 15 块**（`manualUnwrapped`） | 解锁 T2/Stack；文案 “upgrades unlocked” |
| 2 | Automate the Line | C1 | 买齐 3 个自动节点（auto-pry/auto-unwrap/auto-export） | 解锁 T3；检查模式/探测器 |
| 3 | The Golden Wrapper | C2 | 探测器定位并拆出金券，或清完 50 箱最后一箱 | 结局页 |

- 完成时中央横幅 + 事实板点亮；不引入倒计时/强制结束。
- C1 必须手动完成；自动线不能代做；完成后自动线继续跑。
- 过程中可随时买托盘/撬棍/Stack；T2 只在 C1 后。

## 7. 金色糖纸 / 探测器

- **探测器路线（正常）**：买 `t3-detector` 80 → 桌上探测器；买后在已开封板条箱前排/上层内箱标金；无已开封箱则等下一次开箱；始终只一个。准星看探测器 → HUD 大致方位箭头 + NEAR/FAR（不给精确点）。金券巧克力在浅层；自动优先搬上桌，阶段 2 遇金暂停；玩家/自动都能拆；拆开先给普通 FOIL 再揭示。
- **最后一箱路线（完成主义）**：不买探测器 → C3 开始 `lastBox` pending；第 400 个/最后一箱被拿取时标金；打开/倒出/拆开时揭示；全清约 2.8–3.3 h，不是正常通关。
- **揭示/暂停/慢动作**：金券揭示时自动线暂停；世界动画 0.35x、0.7 s（不缩放输入/存档/计时）；暖金微粒+柔光，不压暗全场、无强光柱；玩家仍可移动/拾取；只有玩家左键夺取结束。
- **模型**：金色糖纸巧克力条（巧克力主体 + 两端拧结/压褶金箔 + 暖金 emissive + 柔光晕），不是拉长金块；出现短暂暖金闪光+金尘；夺取全屏暖白闪+径向粒子+短辉光 → 结局。
- **唯一性/守恒**：容器标记迁移；24,000 守恒；自动绝不送走；读档不重复；无库存兜底为纯金糖纸（不计巧克力）。
- 结局页：时间/巧克力（`chocolatesUnwrapped`）/箱数（`cratesOpened`）+ F1–F5 + credits + PLAY AGAIN。

## 8. 平衡（下界模型，未证明 band）

`tools/balance_sim.py --runs 1000` ×3 seeds（3000/profile；efficient lower-bound policy：tray→auto-pry→Stack I→auto-unwrap→auto-export→detector）：

| 档位 | p50 | p95 | 完成率 | 全清（单独） |
|---|---|---|---|---|
| slow | 5:20.4 | 5:22.4 | 100% | 2.93 h |
| normal | **3:46.1** | 3:47.3 | 100% | 2.91 h |
| fast | **3:03.0** | 3:03.9 | 100% | 2.89 h |

- **band 未达成**：normal p50 3:46 < 4:00；fast p50 3:03 < 3:30；normal p95、slow p95、100% 完成、全清 2.8–3.3 h 均 PASS。
- 策略敏感度：tray-min（168 FOIL）normal 4:05/4:06、fast 3:17、slow 5:21、全清 2.91 h；strict minimum（156）normal 6:04、slow 8:23、fast 4:36、全清 2.94–2.98 h。
- 这是严格下界（无失误/绕路/读板/目视搜索/瞄准开销），**不是真人实测**；真人 5 局未做，不声称 band 达成。未改冻结成本/前置，未伪造 PASS。

## 9. 技术方案

### 9.1 架构

```text
src/core/     纯规则（无 THREE/DOM/window）
  state.js    数据 v6 + 迁移 + 箱/手/堆/托盘/撬板/新原语/守恒
  golden.js   金券/探测器/最后一箱/标记迁移/揭示
  automation.js 自动三阶段状态机/按块事务/jobs
  economy.js  时钟、FOIL、Sugar Rush、购买、claim、DEMO
  challenges.js / save.js / select.js
src/world/    表现层（只读 state）
  materials.js / scene.js / magic.js / pile.js / fx.js
  board.js / interaction.js / drag.js / hud.js
src/input/    pointer lock / raw / 键盘降级 / 左键松开+取消
src/boot.js   菜单、存档、主循环、性能治理、慢动作
src/tuning.json / copy.json  唯一数值/文案来源
```

- 构建：`tools/build_game.py` 合并 shell + copy + tuning + core/world/input/boot + 去 warning 的 three.min.js；构建时只删除**整行源码注释**；项目预算已提高到 **5,000,000 B**（用户 2026-11-01 检查点后批准），源码保留完整注释。
- 单文件内 `GW` 命名空间；core 不 import three/DOM/window。
- 启动：DOM ready → 存档/WebGL 检测 → 场景/箱堆/魔法层 → 标题页 → PLAY 指针锁定 → 主循环。
- 主循环：input → core.tick（真实 dt） → interaction.update（真实 dt） → world.update（动画 dt 可被金券慢动作缩放） → hud → board → events。

### 9.2 渲染/性能

| 项 | 预算/现实 |
|---|---|
| 场景网格 | ≤130；旧机械自动线删除后重新计数 |
| draw calls | ≤120 |
| 三角面 | <60k |
| 灯光 | 1 ambient + 1 directional；无实时阴影 |
| 材质 | Lambert/Basic + Canvas 程序纹理；无外部图片/字体/音效 |
| 像素比 | min(dpr,1.5)；低帧率降 |
| 可见巧克力 | ≤822（13×60 堆 + 24 托盘 + 6 手 + 12 飞行；箱内 60 与目标堆此消彼长） |
| 传送带 | **无短传送带**；只保留东墙铁窗框/窗扇 + 黑色渐变蒙版；**无墙外模型** |
| 单文件 | 当前项目上限 **5,000,000 B**（用户 2026-11-01 检查点后批准；v0.7.5 当时为 1,450,000）；当前实现 1,446,840 B |

- 窗外仍是 3D 近/中/远低多边形 + 雾/雪/视差；东墙窗口内只有铁窗结构 + 黑渐变蒙版，没有短传送带。
- 无实时阴影/后处理/PBR/外部素材/CDN；自动化视觉只用几何体/Canvas/粒子；v0.7.5 的光点载体是几何体 + 发光 sprite，不是魔法手。

### 9.3 存档 v6

```json
{
  "version": 6, "started": true, "foil": 128,
  "manualUnwrapped": 15, "chocolatesUnwrapped": 96, "chocolatesExported": 96,
  "cratesOpened": 3, "cratesCleared": 3,
  "nodes": ["t1-crowbar","t1-tray","t2-auto-pry"],
  "challenge": 3, "elapsedMs": 142000, "sugarRushMsLeft": 0,
  "pile": [8,8,8,"… 50"], "openCrates": [4,7],
  "hand": [{"kind":"box","chocolates":60}],
  "table": [null,{"chocolates":60,"open":false,"auto":true},null,null,null],
  "stacks": [{"slot":1,"x":-1.60,"z":0.45,"seed":12345,"remaining":"…15hex","wrapped":true}],
  "tray": {"x":3.35,"z":0.45,"chocolates":18},
  "pry": {"12":2},
  "golden": null,
  "automation": {"jobs":[],"reservations":[]}
}
```

- `SAVE_VERSION=6`，accept 1–6；v1–v5 迁移见 docs/16 §8；旧 1:1/autoRates/hunt 字段删除。
- key `golden-wrapper-save`；每 3 s + 关键/自动事件写；DEMO 独立只读；PLAY AGAIN 清新档。
- 自动线按块提交，读档从最后提交状态重启；不重复 FOIL/不丢库存。

## 10. 文案/事实/版权

- F1 `11 December`；F2 `Grand Theater, our school`；F3 `Winter Concert`；F4 `Charlie and the Chocolate Factory`；F5 `Tickets: ask the concert committee`。
- 不写时间/票价/阵容/年份；英式拼写；数字千分位。
- Credits 固定：Design Chace；AI tools DeepSeek Harness（deepseek-flash），2026；three.js r158 MIT；primitives/Canvas only；无版权角色声明；system fonts。

## 11. 测试与已知限制

### 11.1 门禁（2026-11-01，最终 build）

| 门禁 | 结果 |
|---|---|
| `check_copy.py` | **OK**：facts=5、credits=7、cursor guards=12、11 节点、50×8×60、save v6、2 FOIL、C1 15、C2 156、7.4 m 桌、东墙铁窗目标（无短带渲染）、8 箱/开顶盒/金券外置/无魔法手、预算 |
| `core_test.py` | **634 pass / 0 fail / 0 skip**（26 groups；1000-op 守恒 fuzz） |
| `select_test.py` | **134 pass / 0 fail**（8 groups） |
| `automation_test.py` | **339 pass / 0 fail**（13 groups） |
| `interaction_test.py` | **186/186 checks，23/23 groups PASS**（含托举手提、铁窗释放、桌面回位、快速点按） |
| `scene_probe.py` | **469/469 checks，21/21 groups PASS**（含铁窗目标、8 箱可见、开顶盒、金券外置、光点载体） |
| `e2e_v07.py --static-only` | **45 pass / 0 fail / 0 skip** |
| `balance_sim.py --runs 1000` | **band 未达成**：normal 3:46.1、fast 3:03.0；p95/slow/100%/全清 PASS；下界模型，未改成本 |
| `node --check` / `py_compile` | 干净 |
| 浏览器运行（Chrome/Edge） | **HELD**：用户手动/授权既有 profile 后验证 |

### 11.2 已知限制/未完成

- **Chrome/Edge 运行验收 HELD**：1280×720/1920×1080、console、断网、FPS、C1–C3、CONTINUE/DEMO、托举手提/铁窗倾倒/8 箱/金券外置的实际画面由用户手动验证；不启动/新建浏览器 profile。
- 真人 5 局、教室 fps、M4、M1/M2 手工修改：未做，不声称。
- **4–6 分钟 band 未被下界模型证明**：efficient normal 3:46、fast 3:03；tray-min normal 4:05 但 fast 3:17；需要真人数据后再决定是否调整成本/目标。
- v0.7.5 的视觉修复有浏览器无关 probe/scene_probe 与软件审查渲染；最终画面 PASS 仍以用户手动验收为准。
- 全清路线约 2.8–3.3 h，只是完成主义备选。

## 12. 变更记录（当前）

| 版本 | 日期 | 变更 |
|---|---|---|
| v0.7.5 | 2026-11-01 | 视觉/交互相位：删短传送带、东墙铁窗本体直选；右键托盘拿在手上/铁窗或桌面释放；8 箱可见；开顶巧克力箱；金券箱外安全位；魔法光点+巧克力/箱模型载体，无魔法手；穿模清理；build 1,446,840 B / `13f538cc…`；浏览器无关门禁全绿；保存检查点 `v0.7.5-checkpoint`；浏览器 HELD |
| v0.7.4 | 2026-11-01 | 2 FOIL/块；11 节点（3 自动 + double/free-taste + detector）；真实库存魔法自动线；save v6；探测器/最后一箱 C3；7.4 m 桌 + 短传送带窗口 + 托盘倾倒回位；手/壳/label/巧克力箱/空箱/倒箱操作修复；build 1,396,815 B / `d48e52b9…`；浏览器无关门禁全绿；balance lower-bound normal 3:46/fast 3:03（band 未达成，如实记录）；浏览器 HELD，不 tag |
| v0.7.3 | 2026-10-31 | 右→左桌面流程、东墙传送带舱门、单托盘、长按拆糖、堆叠、撬棍、选中代理、14 节点/C2 156、save v5；浏览器 HELD |

> v0.1–v0.7.3 的变更、旧验收、检查点与历史浏览器记录见 [docs/13-history.md](13-history.md)。
