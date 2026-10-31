# 游戏设计文档 — The Golden Wrapper（金色糖纸）

版本 **v0.7.3** · 2026-10-31 · 状态：**代码/静态完成，Chrome/Edge 运行验收 HELD**

对应作业：EAP AI Foundations — Winter Concert AI Project（产品选项：**Game**）
当前实现合同：[docs/14-v0.7.3-contract.md](14-v0.7.3-contract.md)。历史版本与旧验收见 [docs/13-history.md](13-history.md)。

> 最终 build：`game/the-golden-wrapper.html` **1,234,597 B / sha256 `bf41db00…`**。
> 浏览器无关门禁：core 523/0、select 113/0、interaction 69/69、static 32/0、balance 1000×3 PASS；真实 scene+rig+interaction+core 集成审计 43/43。**Chrome/Edge 运行验收未做，不 tag。**
> **原 3–5 分钟目标未达成**：normal p50 ≈5:16（集成测量 5:27），slow ≈7:03（7:18），fast ≈4:07（4:15）。用户 2026-10-31 知情选择保留 156 FOIL 经济。

---

## 0. 五分钟看懂

你是学校剧院仓库的夜班包装工，在 **15×10×5 m** 的仓库里，从靠西墙的 **50 个板条箱堆**掀板、取出 **8 个巧克力箱**，把箱子搬到长桌，右键倒箱让 **60 块**（3×2×10）巧克力在桌面堆成一堆；右键拿起巧克力、长按左键拆糖纸，拆开的巧克力自动放进回收托盘，再把托盘拖到桌尾的 **传送带窗口**换 **FOIL**。用 FOIL 在科技板上升级、自动化，最后在巧克力堆里找出**金色糖纸**，拿到音乐会邀请函。

- 3D 第一人称、单文件、离线、无游戏内按钮、单货币 FOIL、1 巧克力 = 1 FOIL。
- 三个挑战：手动 First Shift → 建设 Automate the Line → 搜索 The Golden Wrapper。
- 演出事实只有 F1–F5；英式拼写；原创视觉，不使用原著/电影角色与素材。

## 1. 概念与目标

| 目标 | 落实 |
|---|---|
| 3–5 分钟一局 | **未达成**：normal ≈5:16、slow ≈7:03；用户知情接受 |
| 三个显式挑战 | 手动回收 15 → 买齐三机器 → 找金券 |
| 玩家读到演出信息 | 标题页/事实板/结局页 F1–F5 |
| 巧克力工厂、雪夜、暖灯、金色 | 15×10×5 仓库、单主窗 3D 城市、传送带工业口、暖灯/金箔 |
| 单 HTML、离线可分享 | 1,234,597 B，three.js r158 内联，运行时零网络 |
| 原创、不抄电影 | 只用几何体与 Canvas 程序纹理 |

**明确不做**：2D 降级、多房间、跳跃/重力、物理引擎、实时阴影/后处理/PBR、外部素材/CDN、联网、音效文件、背包 UI、游戏内按钮、新浏览器 profile。

## 2. 核心循环

```text
掀板（无撬棍 4 下 / 有撬棍 1 下）
  → 右键拿箱（共享手容量 1/2/4/6）
  → 桌上放箱 → 右键倒箱（1.4 s，60 块成固定堆）
  → 右键从堆里拿巧克力（最多手容量）
  → 长按左键 700 ms 读条拆整叠
       ├─ 托盘已解锁且空位够 → 自动飞进托盘
       ├─ 无托盘 → 裸巧克力留在手上
       └─ 托盘满 → 拒绝并提示先回收
  → 托盘拖到桌尾传送带 dock → +1 FOIL/块
     或无托盘时把裸巧克力直接送进传送带
  → FOIL 买科技 → 自动化 → 检查模式找金券 → 结局
```

## 3. 世界与操作

### 3.1 平面（+x 右，+z 北；面向主窗时屏幕右 = 世界 -x）

```text
z=+5 北墙： [主窗 4.4×2.8 @x=-4.2]                    [科技板 2.4×1.6 @x=1.6]
x=-7.5 ┌──────────────────────────────────────────────────────────────┐ x=+7.5
       │ 50 箱堆 x[-7.25,-5.26] z[-3.60,+3.60] 高 2.99（屏幕右）        │
       │                                                              │
       │   ┌──────────────────────────────────────────────────┐       │
       │   │ 长桌 8.4×1.6，顶 0.95                             │       │
       │   │ 箱位/倒箱堆（右）→ 工作区 → 托盘 → 传送 dock（左） │       │
       │   └──────────────────────────────────────────────────┘       │
       │   ● spawn (0.9,-1.9) yaw π                                    │
       │                                              [门 x=4.8, z=-5]  │
z=-5 ─ └──────────────────────────────────────────────────────────────┘  [事实板 x=6.4, z=-5]
```

- 房间 **15×10×5 m**；长桌 **8.4×1.6 m**，顶 y=0.95，中心 (0.9,0.6)，rect x[-3.3,5.1]、z[-0.2,1.4]。
- 5 个箱位/固定堆位：x=-2.65/-1.60/-0.55/0.50/1.55，箱 z=0.95、堆 z=0.45；数组顺序就是右→左流程顺序。
- 托盘 home (3.35,0.45)，1.14×0.44，容量 24；可拖到桌面任意有效位置。
- 传送带 dock (4.60,0.60)，0.90×0.56；皮带 x 5.1→7.5，穿东墙工业舱门（中心 y=1.45,z=0.60，开口 1.2×0.95）。舱门是**工业传送口，不是第二扇观景窗**；东墙外是雪夜服务巷道。
- 主窗仍是北墙唯一观景窗（4.4×2.8 @x=-4.2,y=3.0）；门南墙 x=4.8，无玻璃/无门上方窗。
- 出生 (0.9,1.6,-1.9)，yaw π，pitch -0.06；面向主窗时箱堆/主窗在屏幕右，托盘/传送带在左。工作三角 (2.6,-0.4) 可够到托盘、dock、最左箱位；箱堆需走近。
- 50 箱堆：6 列×4 排×4 层=50，整体 7.19(z)×2.99(y)×1.99(x)；r=0 最前/东，正面朝 +x；初始 18 暴露；空箱淡出露出后箱。
- 只渲染可见部分：50 箱 1 InstancedMesh；≤50 开壳；≤400 箱内箱；桌面堆 1 个 ≤780 实例；托盘 24；手 6；隐藏 24,000 只存数据/位图。

### 3.2 操作

| 输入 | 作用 |
|---|---|
| 鼠标移动 | 只转视角；上下 ±80°；锁定后不受屏幕边缘限制；不做光标模拟/夹取 |
| W A S D | 行走 3.0 m/s；房间/桌/箱堆碰撞；不能跳 |
| **左键** | 掀板（无撬棍 4 下、有撬棍 1 下）、买科技、夺金券、吃裸巧克力；**手上有带纸巧克力时，长按 700 ms 拆整叠**（准星外圈圆环转满一圈） |
| **右键** | 巧克力拿起/放下（整叠）、箱内拿箱、桌面放箱、关闭箱倒箱、裸巧克力送传送带、**按住拖拽托盘**（唯一可拖拽物） |
| 科技板 | 准星瞄节点 + 左键买；世界内无按钮 |

- 交互距离 2.6 m；1 帧去重；无 `actionLockMs`/全局 busy；倒箱只锁该槽 1.4 s、撬板只锁该箱约 300 ms、拆糖不锁其他目标。
- 鼠标真实环境未验证；只做工程加固，不声称修复。

## 4. 流程与状态

### 4.1 撬板/拿箱

- 暴露且未开、有箱的板条箱可掀板。
- 无撬棍：每次左键进度 +1，280 ms 木板晃动/灰尘，**不移除反应**；第 4 次打开。进度按箱存入 save v5 `pry`，走开/读档保留。
- 有 Crowbar：一次打开；**不自动拿箱**。
- 右键箱内箱拿 1 箱；手容量共享（箱子/巧克力都占 1 槽）；右键桌面空箱位放 1 箱；空箱淡出后露出后箱。

### 4.2 倒箱/巧克力/堆叠

- 桌面关闭箱右键倒箱：1.4 s 倾倒/盖打开/60 块 6 波×10 落到固定槽堆；空箱侧倒为 occluder，堆空后 0.8 s 淡出释放槽。
- 桌面堆：5 个固定槽堆（倒箱产生）+ 最多 8 个散堆；每堆 60 位位图；10 层×6（`heapLayers`），seed 决定层内抖动/旋转；拿走只留洞，不重排。
- 散堆：右键把手上整叠放到桌面任意有效位置；落点 0.4 m 内同状态堆合并，否则新建；最多 8 个；溢出/无空位提示不吞物品。
- 手上巧克力必须同状态（全带纸或全裸）；右键从堆里取最多手容量（优先取最上层）。
- 长按拆糖：托盘已解锁且空位≥整叠数量 → 全部自动飞托盘；无托盘 → 全变裸留手上；托盘满 → 拒绝。
- 托盘：科技节点解锁；容量 24；渲染为 4 层小堆；可拖到桌面任意有效位置（可覆盖空箱位；不能压关闭箱/活动堆/出桌；dock 可悬出桌尾）。
- 托盘在 dock：停靠并结算全部裸巧克力（+N FOIL），舱门开/皮带转，托盘留 dock 空；空托盘也可立即停靠；之后自动放上的巧克力自动送走。
- 裸巧克力可直接送传送带，每块 +1 FOIL；带纸巧克力必须先拆。
- 吃：左键托盘/桌面裸堆 1 块 → Sugar Rush 120 s，动作 ×1/1.6、自动 ×1.25；期间不能再吃。

### 4.3 提示/HUD

- 提示：`PRY THE PANEL · n MORE`、`PICK UP n CHOCOLATES`、`PUT DOWN CHOCOLATES`、`HOLD LEFT TO UNWRAP`、`DROP THE TRAY ON THE CONVEYOR`、`SEND TO THE CONVEYOR`、`TRAY FULL · RECYCLE`、`STACK FULL`、`EAT (+SUGAR RUSH)`、`CLAIM THE GOLDEN WRAPPER` 等，完整见 `src/copy.json`。
- HUD：左上 FOIL/IN HAND n/max/TRAY n/24（未解锁不显示）；正上挑战；右上计时；准星旁一行提示；底部 Sugar Rush；准星单点 + 临时读条圆环。
- 科技板是 Canvas 纹理 + UV 命中，不为节点建按钮 mesh。

## 5. 科技树（14 节点）

### T1 · TOOLS

| ID | 名称 | 成本 | 前置 | 解锁 | 效果 |
|---|---|---|---|---|---|
| `t1-crowbar` | Crowbar | 12 | — | 1 | 一下撬开 |
| `t1-tray` | Recycle Tray | 12 | — | 1 | 解锁托盘 |
| `t1-stack1` | Stack I | 18 | — | 2 | 容量 2 |
| `t1-stack2` | Stack II | 45 | stack1 | 2 | 容量 4 |
| `t1-stack3` | Stack III | 90 | stack2 | 2 | 容量 6 |

### T2 · MACHINES

| ID | 成本 | 前置 | 效果 |
|---|---|---|---|
| `t2-conveyor` | 24 | crowbar,tray,stack1 | +2/s（旧行为） |
| `t2-winder` | 36 | conveyor | +3/s |
| `t2-chute` | 54 | winder | +5/s |
| `t2-pulley` | 51 | chute | ×2 |
| `t2-secondline` | 77 | pulley | ×1.5 |

### T3 · DETECTORS（C2 后）

`t3-magnet` 60 → `t3-ratchet` 100 → `t3-xray` 150 → `t3-goldentongs` 240。

- C2 最低 = 12+12+18+24+36+54 = **156**；`challenge2Nodes`=conveyor+winder+chute。
- 1 巧克力 = 1 FOIL；自动化 autoRates 保留旧行为，**不扣箱堆库存、不映射新分层**（已知临时限制）。
- 工具削减/改变的是动作方式，不是 1:1 兑换。

## 6. 三层挑战

| # | 名称 | 开放 | 完成 | 奖励 |
|---|---|---|---|---|
| 1 | First Shift | 开局 | 回收 15 块 | 解锁 Stack 档位；文案 “stack upgrades unlocked” |
| 2 | Automate the Line | C1 | 买齐 conveyor+winder+chute | 解锁 T3；检查模式 |
| 3 | The Golden Wrapper | C2 | 找到并点击金券 | 结局页 |

- 完成时中央横幅 + 事实板点亮；不引入倒计时/强制结束。
- 过程中可随时买托盘/撬棍/Stack；C1 前无托盘也能直接把裸巧克力送传送带。

## 7. 金色糖纸

- C2 后进入检查模式：自动线产出按 min(autoRate, 6/s)（磁铁 10.5/s）计，每块 1 hunt；金券概率/保底沿用：
  `p(n)=min(0.000233×XRayMult×(1+GrowthMult×n/120),0.35)`；guard 660（金钳 510）。
- 金券出现在安全托盘/产线，持续发光；必须玩家准星左键夺取，不可自动结算。
- 结局页：时间/巧克力/箱数 + F1–F5 + credits + PLAY AGAIN；facts/credits 与旧版一字不差。
- 24,000 是冗余库存；正常通关只处理很小一部分；不要求清空。

## 8. 平衡（用户已确认保留 156）

`tools/balance_sim.py --runs 1000`（下界模型，非真人）：

| 档位 | p50 | p95 | max | C1 p50 | C2 p50 | hunt p50 | 完成率 |
|---|---|---|---|---|---|---|---|
| slow | 7:03.2 | 7:09.7 | 7:11.5 | 1:32.0 | 5:49.1 | 1:13.9 | 100% |
| normal | **5:15.6** | 5:21.5 | 5:23.0 | 1:02.8 | 4:06.7 | 1:08.9 | 100% |
| fast | 4:07.0 | 4:13.5 | 4:14.8 | 0:44.5 | 3:02.3 | 1:05.1 | 100% |

- 独立 1000×3 集成测量：normal ≈5:27、slow ≈7:18、fast ≈4:15。
- **原 3–5 分钟目标未达成**；用户 2026-10-31 选择保留 156 成本并知情接受。rebaselined PASS：normal 5:15–5:40、p95≤5:45；slow p95≤7:30；fast p50≥4:00；完成率 100%。
- 真人 5 局未做；数字不是真人实测。

## 9. 技术方案

### 9.1 架构

```text
src/core/     纯规则（无 THREE/DOM/window）
  state.js    数据 v5 + 迁移 + 箱/手/堆/托盘/撬板/传送带/守恒
  economy.js  时钟、自动产出、FOIL、Sugar Rush、购买、金券
  challenges.js / hunt.js / save.js
  select.js   纯拾取策略（目标/遮挡/命中顺序）
src/world/    表现层（只读 state）
  materials.js / scene.js / objects.js / pile.js / fx.js
  board.js / interaction.js / drag.js / hud.js
src/input/    pointer lock / raw / 键盘降级 / 左键松开+取消
src/boot.js   菜单、存档、主循环、诊断、性能治理
src/tuning.json / copy.json  唯一数值/文案来源
```

- 构建：`tools/build_game.py` 合并 shell + copy + tuning + core/world/input/boot + 去 warning 的 three.min.js；构建时只删除**整行源码注释**以守住 1.25 MB，源码保留完整注释。
- 单文件内 `GW` 命名空间；core 不 import three/DOM/window。
- 启动：DOM ready → 存档/WebGL 检测 → 场景/箱堆/自动化 → 标题页 → PLAY 指针锁定 → 主循环。
- 主循环：input → core.tick → interaction.update → world.update → hud.update → board.update → events。

### 9.2 渲染/性能

| 项 | 预算/现实 |
|---|---|
| 场景网格 | ≤130；当前 rig 60 mesh + scene 几何，实测以 QA 为准 |
| draw calls | ≤120 |
| 三角面 | <60k |
| 灯光 | 1 ambient + 1 directional；无实时阴影 |
| 材质 | Lambert/Basic + Canvas 程序纹理；无外部图片/字体/音效 |
| 像素比 | min(dpr,1.5)；低帧率降 |
| 可见巧克力 | ≤822（13×60 堆+24 托盘+6 手+12 飞行） |
| 窗口 | **1 个北墙观景窗 + 1 个东墙工业传送舱门**；舱门不算第二扇窗 |
| 单文件 | 1,234,597 B / 1,250,000 B |

- 窗外仍是 3D 近/中/远低多边形 + 雾/雪/视差；舱门外是小型服务巷道（约 4 draw/136 tri）。
- 无实时阴影/后处理/PBR/外部素材/CDN；自动化视觉重锚，行为不变。

### 9.3 存档 v5

```json
{
  "version": 5, "started": true, "foil": 128, "chocolatesRecycled": 96,
  "cratesOpened": 3, "nodes": ["t1-crowbar","t1-tray","t1-stack1"],
  "challenge": 2, "huntPieces": 0, "huntGolden": 0, "elapsedMs": 142000,
  "sugarRushMsLeft": 0, "pile": [8,8,8,"… 50"],
  "openCrates": [4,7],
  "hand": [{"kind":"box","chocolates":60}],
  "table": [null,{"chocolates":60,"open":false},null,null,null],
  "stacks": [{"slot":1,"x":-1.60,"z":0.45,"seed":12345,"remaining":"…15hex","wrapped":true}],
  "tray": {"x":3.35,"z":0.45,"chocolates":18},
  "pry": {"12":2}
}
```

- `totalChocolates` 覆盖箱堆/手/桌箱/堆/托盘，fresh 24,000，操作守恒。
- 接受 v1–v5；v4→v5 迁移：旧 stack→stack1、删 tongs/peeler/gloves、补 tray、`tablePiles`→固定堆、`tearPad`→旧位置带纸散堆、旧 tray 数量→home 托盘、旧 hand 箱→items、pry 空。
- key `golden-wrapper-save`；每 3 s + 关键事件写；DEMO 独立只读；PLAY AGAIN 清新档。

## 10. 文案/事实/版权

- F1 `11 December`；F2 `Grand Theater, our school`；F3 `Winter Concert`；F4 `Charlie and the Chocolate Factory`；F5 `Tickets: ask the concert committee`。
- 不写时间/票价/阵容/年份；英式拼写；数字千分位。
- Credits 固定：Design Chace；AI tools DeepSeek Harness（deepseek-flash），2026；three.js r158 MIT；primitives/Canvas only；无版权角色声明；system fonts。

## 11. 测试与已知限制

### 11.1 当前真实门禁（build `bf41db00…`）

| 门禁 | 结果 |
|---|---|
| `check_copy.py` | OK：14 节点/50×8×60/save v5/10×6 堆/tray 24/C2 156/预算 |
| `core_test.py` | **523/0**（25 groups；1000-op 守恒 fuzz） |
| `select_test.py` | **113/0**（8 groups） |
| `interaction_test.py` | **69/69（11/11 groups）** |
| `e2e_v07.py --static-only` | **32/0/0** |
| `balance_sim.py --runs 1000` | PASS（rebaselined；normal 5:15.6/slow 7:03.2/fast 4:07.0；原 3–5 分钟未达成） |
| 真实 scene+rig+interaction+core 集成审计 | **43/43**（pry/open/take/place/pour/pick/unwrap/tray/dock/recycle/eat/golden） |
| `node --check` / `py_compile` | 干净 |

### 11.2 已知限制/未完成

- **Chrome/Edge 运行验收 HELD**：1280×720/1920×1080、console、断网、FPS、C1–C3、CONTINUE/DEMO 由用户手动验证；不启动/新建浏览器 profile。
- 真人 5 局、教室 fps、M4、M1/M2 手工修改：未做，不声称。
- **3–5 分钟目标未达成**；normal ≈5:16、slow ≈7:03（模拟）/5:27、7:18（集成测量）；用户知情接受保留 156。
- 自动化保留旧行为/视觉/速率；不扣库存、不映射新分层。
- 鼠标真实环境未验证；不做光标移动/夹取；不声称修复。
- 单文件预算 1.25 MB；当前 1,234,597 B，余约 15.4 KB；未来代码增长需先裁剪或经用户批准。

## 12. 变更记录（当前）

| 版本 | 日期 | 变更 |
|---|---|---|
| v0.7.3 | 2026-10-31 | 右→左桌面流程；东墙传送带回收舱门；单托盘科技解锁/任意拖拽/自动放置；右键拿放+长按读条拆整叠；桌面/托盘堆叠；撬棍 1 下/无撬棍 4 下；选中代理修复；14 节点/C2 156；save v5；用户确认 3–5 分钟未达成的平衡 |

> v0.1–v0.7.2 的变更、旧验收、检查点与历史浏览器记录见 [docs/13-history.md](13-history.md)。
