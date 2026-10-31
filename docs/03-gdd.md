# 游戏设计文档 — The Golden Wrapper（金色糖纸）

版本 v0.1 · 2026-10-31 · 状态：设计评审中
对应作业：EAP AI Foundations — Winter Concert AI Project（产品选项：**Game**）

> 本文档是游戏实现的唯一依据。数值均为 v0 初值，最终以 `tools/balance_sim.py` 的输出为准（见 §9.4），但**调参只改 `TUNING`，不改设计**。

---

## 0. 五分钟看懂

**一句话**：你在一间夜班巧克力仓库里拆箱子、拆糖纸、攒巧克力、点科技树，把手工作业变成自动流水线，最后在一堆糖纸里找出金色糖券，解锁音乐会邀请函。

**一局流程**（约 3 分 20 秒）：

| 时间 | 幕 | 你在做什么 | 这时游戏长什么样 |
|---|---|---|---|
| 0:00–0:25 | **First Shift** | 手忙脚乱点箱子：撬箱、取托盘、拿单块、拆糖纸、倒进投料口 | 点击密集，数字一点点涨，糖纸也开始堆起来 |
| 0:25–2:15 | **Automate the Line** | 买 4 个工具减少点击，再买 3 台机器把工序接管 | 按钮逐个消失，传送带转起来，数字自己涨 |
| 2:20–3:20 | **The Golden Wrapper** | 用糖纸货币点探测器，盯着"金券越来越近"，最后亲手点中金色糖纸 | 灯光变金色，保底进度条走满，金券滑出来 |

**为什么这个设计"省事又不掉分"**：
- 整个游戏只有**一个仓库场景**，全部用 CSS / 内联 SVG 画，不需要 3D、不需要美术资源；
- 玩法是**代码主导**的（状态机、经济、概率、存档），大量工作正好落在擅长的部分；
- 三个挑战、3–5 分钟、演出信息都在玩法里，不靠额外包装去凑要求；
- 升级效果是"按钮消失、机器接手"，肉眼可见，演示时很好讲。

---

## 1. 概念

### 1.1 玩家身份

你是 SS Arts and Design Studio 派到学校剧院的**夜班包装工**。音乐会当天要给观众发巧克力，仓库里堆着最后一晚的木箱。传说有一张**金色糖纸**藏在其中，找到它的人可以拿到音乐会的邀请函。

### 1.2 设计目标

| 目标 | 对应作业要求 |
|---|---|
| 一局 3–5 分钟，有明确终点 | Playable in 3–5 minutes |
| 三个显式挑战，三种不同玩法 | At least 3 levels or challenges |
| 玩家在游玩中读到 4 条演出信息 | Learn about the concert / 内容准确 |
| 主题感：巧克力、雪夜、金色、暖灯 | Wonka 主题 + winter concert 氛围 |
| 单文件、离线、可分享 | Complete, working and shareable |
| 原创视觉，不抄角色与电影元素 | No copied material |

### 1.3 明确不做

3D / WebGL、多场景、角色立绘、转生系统、排行榜、联网、多语言、外部素材、音效文件。

---

## 2. 核心循环

### 2.1 主循环

```text
        ┌────────────────────────────────────────────────┐
        │                                                │
  点击拆箱 ──► 完成一块巧克力 ──► +1×combo 巧克力（货币1）
        │            │                                   │
        │            └──► +1 糖纸（货币2）               │
        │                                                │
        ├──► 花巧克力 ──► 工具（少点击）/ 机器（被动产出）┘
        │
        └──► 花糖纸 ──► 探测器 ──► 金券概率↑ / 保底↓
                                 │
                                 ▼
                          金色糖纸出现 ──点击夺取──► 结局
```

一句话版：**点击产生货币 → 货币买"更少点击"和"更多产出" → 产出加速金券出现 → 找到金券结束。**

### 2.2 为什么这样设计

- **升级 = 减少劳动步骤**，不是抽象的 "+10% 产能"。玩家每买一个工具，界面上就少一个按钮；买机器后按钮变成自动状态。这个变化肉眼可见，玩家不用读数字就能感到变强，也便于演讲时解释"我的设计选择"。
- **被动产出 + 点击并存**：前 30 秒必须点（有手感），中段机器接管（有成就感），最后只剩数字和概率（有悬念）。三种手感对应三个挑战。
- **终点明确**：增量游戏最大的问题是"永远玩不完"，与 3–5 分钟要求冲突。这里用"找到金色糖纸"做硬终点，并保底兜底（§8）。

---

## 3. 场景与界面

### 3.1 单场景侧视图

一个画面讲完：左边箱堆，中间三个工位，右边一个大秤，窗户外面在下雪。

```text
┌──────────────────────────────────────────────────────────────────────────┐
│  BARS 128    FOIL 6    1:42    CHALLENGE 2/3 · Automate the Line    [♪]  │
├──────────────────────────────────────────────────────────┬───────────────┤
│  ❄ 窗外雪                              warm bulb ░▒▓      │  TECH TREE    │
│                                                          │  TOOLS        │
│   [箱堆]        ① 木箱台      ② 拆纸台     ③ 投料口  [秤]│   ✓ ✓ ○ ○    │
│    ▤▤▤         ┌────────┐   ┌────────┐   ┌──────┐  ╔══╗  │  MACHINES     │
│    ▤▤▤  ────►  │ crate  │──►│ bars   │──►│hopper│  ║  ║  │   ○ ○ ○ ○ ○  │
│    ▤▤          └────────┘   └────────┘   └──────┘  ╚══╝  │  DETECTORS    │
│                                                          │   ○ ○ ○ ○    │
├──────────────────────────────────────────────────────────┤               │
│  NOTICE BOARD   11 December · Grand Theater, our school   │               │
└──────────────────────────────────────────────────────────┴───────────────┘
```

### 3.2 布局与尺寸

| 区域 | 位置 | 尺寸（1280×720 基准） | 内容 |
|---|---|---|---|
| HUD | 顶部通栏 | 高 48px | 巧克力、糖纸、计时、挑战进度、静音开关 |
| 场景 | 左中 | 约 940×520 | 箱堆、三个工位、大秤、窗外雪、灯光 |
| 科技树 | 右侧栏 | 宽 320px | 三组节点、成本、锁定原因 |
| 事实板 | 左下 | 高 72px | 随挑战解锁的演出信息 |
| 覆盖层 | 全屏 | — | 标题页、结局页 |

**硬要求：1280×720 下不出现滚动条。** 页面用 `100dvh` 内 grid 布局，场景用相对定位缩放，不写死像素宽度。

### 3.3 灯光随幕变化

不换场景，只换光。三组 CSS 变量切换即可：

| 幕 | 背景 | 主光 | 附加 |
|---|---|---|---|
| 1 First Shift | 深棕夜（`#1a1410`） | 暖黄吊灯 | 雪花、冷蓝窗光 |
| 2 Automate | 同背景，对比略降 | 暖光 + 传送带冷反光 | 齿轮转动、皮带流动 |
| 3 Golden | 背景加金色径向渐变 | 金色光晕 | 金色粒子、缓慢漂移 |

### 3.4 交互原则

- **直接点场景里的对象**，不在底部另设按钮排；下一步可做的对象加缓慢脉冲描边。
- 不可用 / 已自动化的对象变暗并加 `AUTO` 小徽章。
- 不用 hover 才能发现的可点击区域，不用小于 44×44px 的点击目标。
- 点击立即反馈（动画开始时即计数，不等动画结束），避免"点了没反应"。

---

## 4. 工序系统（核心机制）

### 4.1 三个工位、五道工序

一个木箱里有 **3 块带糖纸的巧克力**。打开它需要五道工序：

| # | 工序 | 工位 | UI 英文 | 玩家动作 | 动画时长 | 结果 | 自动化节点 |
|---|---|---|---|---|---|---|---|
| 1 | 撬箱 | 木箱台 | `PRY OPEN` | 点木箱 | 120ms | 箱盖翻开 | Conveyor / Foreman |
| 2 | 取托盘 | 木箱台 | `LIFT TRAY` | 点托盘 | 150ms | 3 块巧克力摆上台面 | Foreman |
| 3 | 拿单块 | 拆纸台 | `PICK A BAR` | 点一块 | 90ms | 巧克力举到操作位 | Tongs / Tray Rack |
| 4 | 拆糖纸 | 拆纸台 | `TEAR WRAPPER` | 点糖纸 | 160ms | +1×combo 巧克力、+1 糖纸 | Winder |
| 5 | 倒进投料口 | 投料口 | `TIP TO HOPPER` | 点托盘 | 220ms | 巧克力划弧飞进秤，计数跳动 | Chute Ramp |

### 4.2 点击量怎么被科技树削掉

| 已买节点 | 每箱点击 | 每块点击 | 说明 |
|---|---|---|---|
| （开局） | 9 次 | 3.0 | 五道工序全手动 |
| + Crowbar | 8 次 | 2.67 | 工序 1+2 合并 |
| + Crowbar + Tongs | 5 次 | 1.67 | 工序 3+4 合并 |
| + Tongs + Tray Rack | 3 次 | 1.0 | 整托一次拆完 |
| + Tray Rack + Chute Ramp | 2 次 | 0.67 | 工序 5 自动 |
| 全自动 | 0 次 | 0 | 流水线自己跑 |

这张表是设计里最重要的部分：**效率提升是"步骤变少"，不是数字变大。** 演讲时可以直接拿它讲。

### 4.3 开局 60 秒脚本（玩家视角）

```text
0:00  标题页：THE GOLDEN WRAPPER / A Winter Concert Night Shift
      11 December · Grand Theater, our school          [ PLAY ]
0:04  进入仓库。夜，窗外下雪。左侧一摞木箱，右侧一个大秤显示 0。
      木箱在轻轻上下浮，边缘有脉冲描边。
0:06  提示「PRY OPEN」。点一下 → 箱盖翻开，灰尘粒子，提示「LIFT TRAY」。
0:08  点托盘 → 3 块带糖纸巧克力在拆纸台排开。
0:09  提示「PICK A BAR」。逐块点 3 次拿起；每次抬起 90ms。
0:13  提示「TEAR WRAPPER」。逐块点 3 次，糖纸剥开飞向右上角 FOIL 计数 +3。
0:18  提示「TIP TO HOPPER」。点一下，3 块巧克力划弧飞进大秤，BARS +3 并弹动。
0:20  连续操作超过 3 次，出现 COMBO ×1.2，之后每次完成一块 +0.06，最高 ×2.0。
0:24  重复拆箱。点得越快 combo 越高，手动期效率也跟着涨。
0:50  拆出第 24 块 → 「CHALLENGE 1/3 COMPLETE」
      科技树 TOOLS 解锁，买下 Crowbar（15）→ 木箱台两个按钮合成一个。
```

注：上面按较慢的演示点击节奏写；正常游玩（约 3 次点击/秒）会在 0:20–0:35 完成挑战 1。

### 4.4 工位状态机

每个工位有 3 种状态，由已购节点推导，不单独存：

```text
MANUAL    → 需要点击，对象高亮可点
ASSISTED  → 某一步被工具合并（如 Crowbar 后木箱台只有 1 个动作）
AUTO      → 机器接管，按钮消失，显示 AUTO 徽章，不再响应点击
```

规则：**只有"整条线"四台自动开关（Chute Ramp + Winder + Conveyor + Foreman）都有了，才算全自动**（挑战 2 的条件）。在此之前机器只是"减少人工"，不能停手。

---

## 5. 经济系统

### 5.1 两种货币

| 货币 | UI 名 | 来源 | 用途 | 设计作用 |
|---|---|---|---|---|
| 巧克力 | `BARS` | 每拆开一块巧克力得 `1 × combo`；机器被动产出 | 买工具、机器（T1、T2） | 主成长曲线 |
| 糖纸 | `FOIL` | 每开一箱得 1（买了 Foil Magnet 后 ×2） | 只买探测器（T3） | 第二分支，决定找金券速度 |

两种货币不互通，避免"一个数字包打天下"。

### 5.2 连击（combo）

- 连续完成巧克力（间隔 < 1.2 秒）触发；
- 每次完成 +0.06，上限 ×2.0；
- 停手 0.4 秒后开始衰减（0.5/秒），衰减到基线 ×1.0（不清零、不额外惩罚）；
- 只作用于点击产出，不作用于被动产出；
- HUD 显示 `COMBO ×1.4`，数值弹动。

作用：让前 30 秒的点击有技巧感和节奏感，也提高手动期效率，让玩家更快见到第一次升级。

### 5.3 被动产出

```text
passive = ( Winder? 4 : 0 ) + ( Conveyor? 6 : 0 ) + ( Foreman? 10 : 0 )
passive = passive × ( Turbo Pulley? 2 : 1 ) × ( Second Line? 1.5 : 1 )
```

- 单位：bars/s。
- 买了机器就立刻开始产出（不必等全自动），这是机器值得买的原因。
- 被动产出同时计入"开箱数"（用于保底）：`crates/s = passive / 3`。
- 全部自动化后玩家可以不点，产出继续；但**点击仍然可以额外加钱**，鼓励继续参与。
- **检查模式（Inspection Mode）**：挑战 3 开始后，开箱速度被限制在 **3 箱/秒**（叙事：金色糖纸要逐张检查，机器不能全速）。它让金券阶段长度稳定在 40–70 秒，不受手速影响，也避免高吞吐时画面失控。

### 5.4 显示规则

- 整数、千分位（`1,234`）；
- 计时 `m:ss`，从第一次点击开始计；
- 被动产出在 HUD 右侧显示 `+25 bars/s`（买了第一台机器后才出现）。

---

## 6. 科技树

### 6.1 结构

三层，共 **13 个节点**。树从一开始就可见，但锁着的节点显示"解锁条件"。

| 层 | 分组 | 货币 | 节点数 | 作用 |
|---|---|---|---|---|
| T1 | `TOOLS` | 巧克力 | 4 | 合并 / 跳过手工步骤 |
| T2 | `MACHINES` | 巧克力 | 5 | 自动接管工序 + 被动产出 |
| T3 | `DETECTORS` | 糖纸 | 4 | 提升金券概率与保底速度 |

### 6.2 节点表（v0 数值）

**T1 · TOOLS**

| ID | 名称 | 成本 | 效果 | 场景变化 | 前置 |
|---|---|---|---|---|---|
| `t1-prybar` | Crowbar 撬棍 | 15 | 工序 1+2 合并为一次点击 | 木箱台出现撬棍，两个按钮合成一个 | — |
| `t1-tongs` | Tongs 夹子 | 35 | 工序 3+4 合并：每块一次点击 | 拆纸台出现夹子，拿起即拆纸 | prybar |
| `t1-trayrack` | Tray Rack 托盘架 | 60 | 整托一次拆完（每箱点击降到 3） | 拆纸台加托架，一次剥完整托 | tongs |
| `t1-ramp` | Chute Ramp 斜槽 | 95 | 工序 5 自动入账 | 投料口加斜槽，巧克力自动滑入 | prybar |

**T2 · MACHINES**

| ID | 名称 | 成本 | 效果 | 场景变化 | 前置 |
|---|---|---|---|---|---|
| `t2-winder` | Winder 缠绕机 | 80 | 工序 4 自动；被动 +4 bars/s | 拆纸台出现滚轮，糖纸自动卷走 | trayrack |
| `t2-conveyor` | Conveyor Belt 传送带 | 135 | 工序 1 自动；被动 +6 bars/s | 箱堆到木箱台之间出现传送带 | ramp |
| `t2-foreman` | Night Foreman 守夜人 | 215 | 工序 2 自动；被动 +10 bars/s | 纯机械臂出现（**不是角色**），取托盘 | conveyor |
| `t2-pulley` | Turbo Pulley 涡轮 | 340 | 被动产出 ×2 | 齿轮转得更快 | foreman |
| `t2-secondline` | Second Line 第二条线 | 540 | 被动产出 ×1.5（并行线） | 背景出现第二条流水线 | pulley |

**T3 · DETECTORS**（解锁：挑战 2 完成）

| ID | 名称 | 成本 | 效果 | 场景变化 | 前置 |
|---|---|---|---|---|---|
| `t3-magnet` | Foil Magnet 糖纸磁铁 | 20 foil | 糖纸产量 ×2 | 糖纸堆出现磁铁，糖纸飞入 | — |
| `t3-ratchet` | Ratchet Oil 棘轮油 | 40 foil | 金券保底增长 +50% | 保底进度条移动更快 | magnet |
| `t3-xray` | X-Ray Lamp X 光 | 70 foil | 金券基础概率 ×2 | 机器上方出现扫描灯 | ratchet |
| `t3-goldentongs` | Golden Tongs 金钳 | 110 foil | 保底箱数 300 → 200 | 投料口出现金色夹钳 | xray |

### 6.3 依赖图

```text
prybar ─► tongs ─► trayrack ─► winder
   └────► ramp ─► conveyor ─► foreman ─► pulley ─► secondline

[挑战2完成] ─► magnet ─► ratchet ─► xray ─► goldentongs
```

### 6.4 交互规则

- 节点卡片显示：名称、成本、效果一句话、前置；已购显示 ✓。
- 买不起：成本数字变红，点击无效并轻微抖动。
- 前置不满足：显示 `Requires: xxx`。
- 已购买：卡片灰掉并打勾，不可重复购买。
- 购买立即生效并**在场景里产生可见变化**（这是本设计的卖点，必须做）。

---

## 7. 三层挑战

### 7.1 挑战表

| 挑战 | 名称 | 开放条件 | 完成条件 | 完成奖励 | UI 呈现 |
|---|---|---|---|---|---|
| **1/3** | `First Shift` | 开局 | 手工拆出 **24 块**巧克力 | 解锁 T1 工具 | 顶部 `CHALLENGE 1/3` + 进度 `0/24` |
| **2/3** | `Automate the Line` | 挑战 1 完成 | 买齐 4 个自动开关（Chute Ramp + Winder + Conveyor + Foreman），五道工序全部 AUTO | 解锁 T3 探测器；金券开始可能掉落 | 进度 `2/4 switches`；全自动时全部工位亮 AUTO |
| **3/3** | `The Golden Wrapper` | 挑战 2 完成 | 找到并点击金色糖纸 | 结局页 | 保底进度条 `GOLDEN WRAPPER` |

**注意：三个挑战的动作完全不同**——手动、建设、搜索。这是为了让"3 levels or challenges"站得住，而不是三个换皮的同一种挑战。

### 7.2 完成时的反馈

- 屏幕中央横幅 1.2 秒：`CHALLENGE 1/3 COMPLETE`；
- 事实板解锁一条演出信息（见 §11.1）；
- 场景灯光 / 元素有对应变化（传送带启动、磁铁出现等）。

---

## 8. 金色糖纸（通关条件）

### 8.1 隐喻

"在一堆糖纸里找一根针"。每拆开一箱，都有很小概率发现金色糖纸；没找到时，界面会暗示"越来越近"，而不是无限干等。

### 8.2 概率与保底（v0）

只在挑战 2 完成后开始判定。以"挑战 2 之后开过的箱数" `n` 计：

```text
growth = Ratchet ? 1.5 : 1.0
p(n)   = min( pBase × XRayMult × (1 + growth × n / 40), 0.35 )

pBase    = 0.004     # 基础概率 0.4%
XRayMult = 2         # 买 X-Ray Lamp 后
growth   = 1.5       # 买 Ratchet Oil 后，增长项再 ×1.5
保底     → n ≥ 300 必定出现（买 Golden Tongs 后 200）
```

- 期望通关时间由模拟器校准（§9.4），目标中位数 3:20。
- 概率只作用于"挑战 2 之后"的箱子，所以不可能在前期误触发。
- 挑战 3 开始后进入**检查模式**（§5.3）：箱速上限 3 箱/秒。因此金券阶段长度稳定在 40–70 秒，与手速无关。

### 8.3 探测器怎么加速

| 节点 | 对公式的作用 | 玩家感受到的 |
|---|---|---|
| Foil Magnet | 糖纸产量 ×2 | 更快买到后面三个 |
| Ratchet Oil | 增长变快 | 保底条越走越快 |
| X-Ray Lamp | 基础概率 ×2 | 金色提示更早出现 |
| Golden Tongs | 保底 300→200 | 末段冲刺 |

### 8.4 保底进度 UX

- 投料口上方显示一条金色细条，随 `n / 保底值` 填充；
- 填充到 50% 后，场景开始有金色粒子；
- 进度条不做精确数字（避免玩家算时间），只用"很近"的视觉暗示。

### 8.5 终局演出

1. 金色糖纸在投料口出现：**全场减速**（其他动画放慢到 0.3×），背景变暗，金色光束；
2. 金色糖纸滑出、停在中间，显示 `CLAIM`；
3. 玩家点击 → 金色粒子爆发 → 0.6 秒白闪 → 结局页。

必须由玩家点击完成，不做自动进入结局：给玩家"是我找到的"的主动权，也是演讲时的收尾动作。

### 8.6 结局页内容

```text
YOU FOUND THE GOLDEN WRAPPER

Time           3:24
Bars unwrapped 643
Crates opened  214

YOU ARE INVITED
11 December · Grand Theater, our school
Winter Concert
Theme: Charlie and the Chocolate Factory
Tickets: ask the concert committee

Credits
Design: [student name]
AI tools: [tools + versions]
Art: CSS and inline SVG only. No characters, logos or artwork
from the book or films were used. Fonts: system fonts.

[ PLAY AGAIN ]
```

---

## 9. 数值与节奏

### 9.1 目标节奏

| 里程碑 | 目标时间 | 判定 |
|---|---|---|
| 第一次升级（Crowbar） | 0:10–0:25 | 玩家刚觉得"重复"时出现转机 |
| 挑战 1 完成（24 块） | 0:20–0:35 | 手部节奏形成后立刻给正反馈 |
| T1 全部买完 | 1:10–1:45 | 点击量降到 2 次/箱 |
| 挑战 2 完成（全自动） | 2:00–2:40 | 机器接管，玩家开始"管理" |
| 金色糖纸出现 | 2:30–3:40 | 悬念段，检查模式限速后稳定 |
| 通关中位数 | **3:20 ± 0:15** | 硬性验收 |
| 最长 | ≤ 4:30 | 保底 + 检查模式共同兜底 |
| 最短 | 普通玩家 ≈ 3:00；手速极快 ≈ 2:30 | 经济门槛自然形成，不靠人工倒计时 |

### 9.2 硬约束的实现方式

- **不引入"倒计时 / 计时器强制结束"**：那会让游戏变成限时挑战，与"incremental"手感冲突，也显得刻意。
- **典型玩家在 3:00 之后完成**：这由经济门槛自然形成——挑战 2 的 4 个开关总成本 + 被动产出曲线，普通手速（约 3 次点击/秒）到全自动约 2:15，再经过检查模式限速的 40–70 秒悬念段，落在 3:00–3:40。
- **最长 4:30 以内**：检查模式下箱速上限 3 箱/秒，保底 300 箱最多 100 秒；全自动最晚约 2:40 达成 → 总时长上限约 4:20。
- 手速极快（4.5 次点击/秒以上）的玩家可能 2:30 左右完成，这是增量游戏的正常现象；brief 的 "3–5 minutes" 按典型游玩计，不针对极限手速。
- 若正式模拟器显示不符，**优先调**：保底值 → 概率参数 → 检查模式上限 → T2 成本 → T1 成本。**不改设计结构。**

### 9.3 v0 常量（实现初值，待模拟器校准）

| 常量 | v0 值 | 说明 |
|---|---|---|
| `crateBars` | 3 | 每箱巧克力块数 |
| `crateFoil` | 1 | 每箱糖纸（磁铁后 2） |
| `comboStep` | 0.06 | 每次完成增加 |
| `comboMax` | 2.0 | 上限 |
| `comboWindowMs` | 1200 | 连击窗口 |
| `comboDecay` | 0.5 /s | 衰减速度 |
| `passive` | Winder 4 / Conveyor 6 / Foreman 10 | bars/s |
| `pulleyMult` | 2.0 | |
| `secondLineMult` | 1.5 | |
| `pityBase` | 0.004 | |
| `pityGrowth` | 40 | |
| `pityCap` | 0.35 | |
| `pityGuard` | 300（金钳 200） | 保底箱数 |
| `huntCapCrates` | 3.0 | 检查模式箱速上限 |
| `challenge1Bars` | 24 | |
| 动画时长 | pry 120 / lift 150 / pick 90 / tear 160 / tip 220 ms | |
| 节点成本 | T1 15/35/60/95；T2 80/135/215/340/540；T3 20/40/70/110 foil | |

### 9.4 校准方法

工具：`tools/balance_sim.py`（仅标准库）。

- 模拟三种玩家：**慢**（2.0 点击/秒）、**普通**（3.2 点击/秒）、**快**（4.5 点击/秒）；
- 每种跑 1000 局，输出通关时间分布；
- **验收标准**：普通玩家中位数 3:20±0:15、p05 ≥ 2:30、p95 ≤ 4:00；慢玩家 p95 ≤ 5:30（压力档）；快玩家中位数 ≤ 2:50；
- 结果表写回本文档附录 C，并把最终常量写进代码 `TUNING`；
- 附录 C 目前填入的是一版**初步粗模拟**（贪心玩家模型、100 局/档），用于确认 v0 常量的量级正确，不是最终校准结果。

---

## 10. 视觉与动效

### 10.1 美术策略：2D 侧视，零 3D

- 所有东西是平面图形：矩形、圆角、渐变、内联 SVG。
- 深度感用三层就够：背景墙（暗）、中景工位、前景箱堆（亮 + 大）。
- **不做 3D 的理由**：学校电脑性能未知、WebGL 在投影/老显卡上风险高、失败 3D 比刻意 2D 更扣分、实现与调试成本高。
- 色彩（CSS 变量）：

```text
--bg-dark    #1a1410   仓库夜
--wall       #2a2018   远墙
--choco      #6b3f24   木箱
--choco-lt   #8a5730   木箱高光
--warm       #f2b25c   吊灯暖光
--snow       #eef4ff   雪
--gold       #ffd76a   金色糖纸
--foil       #cfd6e4   糖纸银
--text       #f6ead6   正文
```

### 10.2 动效清单（全部 CSS，`transform` / `opacity`）

| 对象 | 触发 | 动效 | 时长 |
|---|---|---|---|
| 木箱 | 可点击 | 上下浮动 2px + 描边脉冲 | 1.6s 循环 |
| 箱盖 | 撬开 | `rotateX(-120deg)` | 120ms |
| 托盘 | 取出 | 从箱内 `translate` 到台面 | 150ms |
| 巧克力块 | 拿起 | `scale(1)→scale(1.25→1)` | 90ms |
| 糖纸 | 拆开 | 两片 `rotate` + `translate` 飞出 | 160ms |
| 糖纸碎片 | 拆开 | 12 个对象池 div 星散 | 420ms |
| 巧克力 | 入账 | 抛物线 `translate` + `rotate` | 220ms |
| 计数 | 增加 | 数字 `scale` 弹动 | 180ms |
| 传送带 | 已买 conveyor | `background-position` 循环 | 1s 循环 |
| 齿轮 | 已买 pulley | `rotate` 加速 | 2s→0.6s |
| 雪花 | 常驻 | 8–12 个 div 横向漂落 | 6–10s 循环 |
| 金色粒子 | 保底 > 50% | 金色小点上升 | 1.8s 循环 |
| 金券出现 | 触发 | 全场 `transition-duration` 放慢 + 光束展开 | 400ms |
| 白闪 | 点击夺取 | 全屏白色 `opacity 0→1→0` | 300ms |

### 10.3 性能预算

- 动画元素 ≤ 60 个；粒子用 12 个 div 的对象池复用；
- 只用 `transform` / `opacity`，不触发布局；
- 每帧一次性读取 `dt`，只更新变化过的文本（脏标记）；
- 高速阶段（被动 > 20 bars/s）**不逐箱动画**：箱子改成"流"（背景 + 飞过的方块），数字直接滚动；
- 目标：普通笔记本 60fps，最低不低于 30fps。

---

## 11. 内容与文案（演出信息）

### 11.1 演出信息（F1–F4 为事实，F5 为指路句）

| # | 事实 | 标准写法 | 出现位置 | 解锁时机 |
|---|---|---|---|---|
| F1 | 日期 | `11 December` | 标题页 + 事实板 + 结局页 | 开局 |
| F2 | 地点 | `Grand Theater, our school` | 标题页 + 事实板 + 结局页 | 开局 |
| F3 | 演出名 | `Winter Concert` | 事实板 + 结局页 | 挑战 1 完成 |
| F4 | 主题 | `Charlie and the Chocolate Factory` | 事实板 + 结局页 | 挑战 2 完成 |
| F5 | 票务（指路句） | `Tickets: ask the concert committee` | 结局页 + 事实板 | 挑战 2 完成 |

设计意图：**"easy to find" 靠三处冗余**——标题页直接给 F1/F2，事实板随进度补齐，结局页集中重述全部。评阅人无论从哪进都能看到。

### 11.2 标题页

```text
THE GOLDEN WRAPPER
A Winter Concert Night Shift

11 December · Grand Theater, our school

[ PLAY ]        [ CONTINUE ]（有存档时）
```

### 11.3 事实板

左下角固定区域，逐条点亮；未解锁显示 `■■■`。挑战完成时点亮并轻微闪一下。

### 11.4 结局页

见 §8.6。四条事实 + 指路句集中重述，字号不小于 16px。

### 11.5 Credits 格式（必须与 rubric 的 "credits complete" 对齐）

```text
CREDITS
Design: [student name]
AI tools: [tool names and versions]
Art: CSS and inline SVG only.
No characters, logos or artwork from the book or films were used.
Fonts: system fonts.
```

### 11.6 未确认信息的处理规则

- 只写已确认事实（F1–F4）；票务未知就用 F5 指路句，**不编时间、价格、演出阵容**。
- 如果 Q1/Q2（开演时间、票务）后续确认，只改 `FACTS` 配置，不改布局。
- 任何被标注 `TBC` 的内容都不许出现在成品里。

### 11.7 UI 英文文案

集中在 `COPY` 配置，完整清单见 **附录 A**，逐句校对语病后冻结。

---

## 12. 状态与存档

### 12.1 状态结构

```json
{
  "version": 1,
  "bars": 128,
  "foil": 6,
  "unwrapped": 96,
  "crates": 32,
  "combo": 1.4,
  "nodes": ["t1-prybar", "t1-tongs", "t2-winder"],
  "challenge": 2,
  "huntCrates": 0,
  "goldenFound": false,
  "elapsedMs": 142000,
  "muted": false
}
```

- `challenge`：0=标题页，1/2/3=当前挑战，4=结局；
- 派生值（被动速率、点击量、工位状态）由 `nodes` 计算，不存；
- 事件（金券出现）不存，载入后由保底/概率重新判定。

### 12.2 存档策略

- key：`golden-wrapper-save`；`localStorage`；
- 每 3 秒存一次；挑战完成、购买节点、金券出现时立即存；
- `version` 不匹配时**丢弃旧档**，从标题页开始；
- 不实现离线收益（一局只有几分钟，离线收益没有意义且会破坏 3–5 分钟规格）。

### 12.3 载入流程

- 标题页有存档时显示 `CONTINUE`；点击恢复全部状态；
- 无存档只有 `PLAY`；
- 结局页提供 `PLAY AGAIN`（清档重开）；
- 标题页角落有一个小的 `RESET`（点击需二次确认，防止误触）。

**设计目的**：演示时先在家玩到后期存好档，现场点 `CONTINUE` 直接展示自动化流水线与金券阶段，不用占用演讲时间从头玩。

---

## 13. 技术架构

### 13.1 单文件结构

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>The Golden Wrapper</title>
  <style> /* 全部样式 */ </style>
</head>
<body>
  <!-- HUD / scene / tech tree / notice board / overlays -->
  <script>
    'use strict';
    const TUNING = { ... };   // 全部数值
    const NODES  = [ ... ];   // 科技树
    const FACTS  = [ ... ];   // 演出信息
    const COPY   = { ... };   // 全部界面文案
    // state / actions / economy / render / input / save / boot
  </script>
</body>
</html>
```

### 13.2 数据驱动

- 工序、节点、事实、文案全部是**数据**，逻辑只消费数据；
- 改演出日期 / 改数值 / 加一个升级，都不需要动流程代码；
- 这也是 rationale 里可以写的技术决定："data-driven design keeps the committee's details editable without touching game logic"。

### 13.3 主循环

```text
requestAnimationFrame(loop)
  dt = min(now - last, 100ms)
  elapsedMs += dt
  economy: 被动产出、combo 衰减、挑战检查、保底判定
  render:  只更新变化过的 DOM 文本与状态类
  save:    每 3 秒
```

### 13.4 规模

- 预计 700–900 行（含 CSS）；
- 无依赖，`file://` 直接可跑；
- 不写构建步骤、不写 `package.json`。

---

## 14. 兼容与可访问性

- 浏览器：Edge / Chrome 最近两个大版本；不支持 IE。
- 离线：全部资源内联，断网可完整玩一局。
- 分辨率：1280×720 无滚动条；1920×1080 正常缩放；1280×720 以下允许整体缩放。
- 对比度：正文与背景对比 ≥ 4.5:1；关键信息不只靠颜色区分（加图标 / 文字）。
- 点击目标 ≥ 44×44px；不用 hover 才能触发的交互。
- 尊重 `prefers-reduced-motion`：关闭粒子与循环位移动画，保留状态变化。
- 不强制键盘操作；鼠标可完成全部流程。

---

## 15. 演示动线（3–5 分钟演讲）

| 时间 | 做什么 | 说什么（要点） |
|---|---|---|
| 0:00–0:35 | 标题页 | 我是谁、给谁做的：学校 Winter Concert 的夜班仓库游戏，主题 Charlie and the Chocolate Factory |
| 0:35–1:35 | 现场玩 First Shift | 展示"拆箱五道工序"和"手工作业很慢"——这正是后面升级的意义 |
| 1:35–2:25 | 点 `CONTINUE` 载入存档 | 展示自动化后的流水线、科技树、三个挑战进度 |
| 2:25–3:10 | 触发金券、点击夺取、停在结局页 | 展示邀请函信息与 credits；说"这就是我想让玩家记住的演出信息" |
| 3:10–3:45 | — | AI 过程：哪里做得好（生成骨架、调整布局）、哪里错（具体 bug）、我手工改了什么 |
| 3:45–4:00 | — | 收尾：responsible use（保底不骗玩家、credits 完整） |

**应急方案**：若存档不可用，现场从开局玩 60 秒，然后切换预先截好的 3 张截图（自动化线、金券、结局页）讲完剩余内容。

---

## 16. 测试清单

见 [docs/02-standards.md](02-standards.md) §8。GDD 只列必须验证的规格：

- [ ] 挑战 1 / 2 / 3 都能完成，进度显示正确
- [ ] 五道工序的点击量符合 §4.2 的表
- [ ] 13 个节点均能购买、效果立即体现在场景里
- [ ] 全自动后不点击也能产出，点击仍可加钱
- [ ] 金券必定在保底值之前出现；点击后进入结局页
- [ ] 结局页 4 条事实 + 指路句 + credits 完整
- [ ] 5 局计时：普通玩家中位数 3:20±0:15，全部落在 2:30–4:30
- [ ] 断网可玩，1280×720 无滚动条，控制台无报错
- [ ] CONTINUE 载入后状态正确

---

## 17. 范围守卫（不做什么）

| 不做 | 原因 |
|---|---|
| 3D、多场景、角色立绘 | 成本高、风险高、评分不奖励 |
| 转生 / 声望 / 跨局成长 | 与 3–5 分钟单局冲突 |
| 排行榜、分享、账号 | 无后端，且与评分无关 |
| 音效素材文件 | 增加体积与兼容风险；最多用 WebAudio 生成简单点击音 |
| 多语言、中文界面 | 课程要求英文产品 |
| 手机专门适配 | 只需能打开，不优化 |
| 复杂剧情文本 | 时间应花在 prompt log 和 rationale 上 |

---

## 18. 未决问题

| # | 问题 | 决定人 | 影响 |
|---|---|---|---|
| G1 | 开演时间、票务方式（Q1/Q2） | 老师 / committee | 事实板内容 |
| G2 | 演出年份 | 老师 | 是否写年份（当前策略：不写） |
| G3 | 课程词汇表 | 课程平台 | rationale |
| G4 | 老师对 AI 生成代码的说明要求 | 老师 | 演讲内容 |
| G5 | 学校演示电脑浏览器版本 | 现场确认 | 兼容测试 |
| G6 | 最终数值（模拟器校准后） | 开发 | §9.3 常量 |

---

## 19. 变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v0.1 | 2026-10-31 | 初版：单场景增量玩法、五工序、双货币、13 节点科技树、三层挑战、金券保底、数值框架 |

---

## 附录 A — UI 英文文案表（校对用）

| Key | 文案 | 出现位置 |
|---|---|---|
| `title` | `THE GOLDEN WRAPPER` | 标题页 |
| `subtitle` | `A Winter Concert Night Shift` | 标题页 |
| `date` | `11 December` | 标题页 / 事实板 / 结局页 |
| `venue` | `Grand Theater, our school` | 标题页 / 事实板 / 结局页 |
| `event` | `Winter Concert` | 事实板 / 结局页 |
| `theme` | `Charlie and the Chocolate Factory` | 事实板 / 结局页 |
| `tickets` | `Tickets: ask the concert committee` | 事实板 / 结局页 |
| `play` | `PLAY` | 标题页 |
| `continue` | `CONTINUE` | 标题页 |
| `reset` | `RESET` | 标题页 |
| `hud.bars` | `BARS` | HUD |
| `hud.foil` | `FOIL` | HUD |
| `hud.time` | `TIME` | HUD |
| `hud.rate` | `+12 bars/s` | HUD（购买第一台机器后） |
| `station.crate` | `CRATE TABLE` | 场景 |
| `station.bench` | `UNWRAP BENCH` | 场景 |
| `station.hopper` | `HOPPER` | 场景 |
| `prompt.pry` | `Click the crate to pry it open.` | 场景提示 |
| `prompt.lift` | `Lift the tray out.` | 场景提示 |
| `prompt.pick` | `Pick a bar.` | 场景提示 |
| `prompt.tear` | `Tear off the wrapper.` | 场景提示 |
| `prompt.tip` | `Tip the tray into the hopper.` | 场景提示 |
| `auto.badge` | `AUTO` | 工位徽章 |
| `challenge.1` | `CHALLENGE 1/3 · First Shift` | HUD |
| `challenge.2` | `CHALLENGE 2/3 · Automate the Line` | HUD |
| `challenge.3` | `CHALLENGE 3/3 · The Golden Wrapper` | HUD |
| `challenge.1.done` | `CHALLENGE 1/3 COMPLETE — tools unlocked.` | 横幅 |
| `challenge.2.done` | `CHALLENGE 2/3 COMPLETE — the line runs itself.` | 横幅 |
| `challenge.2.progress` | `2/4 switches` | HUD |
| `tree.tools` | `TOOLS` | 科技树 |
| `tree.machines` | `MACHINES` | 科技树 |
| `tree.detectors` | `DETECTORS` | 科技树 |
| `tree.buy` | `BUY` | 科技树 |
| `tree.requires` | `Requires: ` | 科技树 |
| `tree.locked` | `LOCKED` | 科技树 |
| `node.prybar` | `Crowbar` | 科技树 |
| `node.tongs` | `Tongs` | 科技树 |
| `node.trayrack` | `Tray Rack` | 科技树 |
| `node.ramp` | `Chute Ramp` | 科技树 |
| `node.winder` | `Winder` | 科技树 |
| `node.conveyor` | `Conveyor Belt` | 科技树 |
| `node.foreman` | `Night Foreman` | 科技树 |
| `node.pulley` | `Turbo Pulley` | 科技树 |
| `node.secondline` | `Second Line` | 科技树 |
| `node.magnet` | `Foil Magnet` | 科技树 |
| `node.ratchet` | `Ratchet Oil` | 科技树 |
| `node.xray` | `X-Ray Lamp` | 科技树 |
| `node.goldentongs` | `Golden Tongs` | 科技树 |
| `golden.spotted` | `The golden wrapper is close.` | 场景 |
| `golden.claim` | `CLAIM` | 场景 |
| `end.title` | `YOU FOUND THE GOLDEN WRAPPER` | 结局页 |
| `end.time` | `Time` | 结局页 |
| `end.bars` | `Bars unwrapped` | 结局页 |
| `end.crates` | `Crates opened` | 结局页 |
| `end.invite` | `YOU ARE INVITED` | 结局页 |
| `end.credits` | `CREDITS` | 结局页 |
| `end.again` | `PLAY AGAIN` | 结局页 |
| `credits.art` | `Art: CSS and inline SVG only. No characters, logos or artwork from the book or films were used. Fonts: system fonts.` | 结局页 |

---

## 附录 B — 常量速查

```text
工序点击（每箱 3 块）
  初始            9
  +Crowbar        8
  +Tongs          5
  +Tray Rack      3
  +Chute Ramp     2
  全自动          0

节点成本
  T1 bars: 15 / 35 / 60 / 95
  T2 bars: 80 / 135 / 215 / 340 / 540
  T3 foil: 20 / 40 / 70 / 110

被动产出（bars/s）
  Winder +4, Conveyor +6, Foreman +10
  × Turbo Pulley 2.0
  × Second Line 1.5

金券
  pBase 0.004, growth 40, cap 0.35
  保底 300 箱（Golden Tongs 200）
  检查模式：箱速上限 3 箱/秒

挑战
  C1: 手工 24 块
  C2: Chute Ramp + Winder + Conveyor + Foreman
  C3: 找到金色糖纸
```

---

## 附录 C — 模拟结果

**初步粗模拟**（贪心玩家模型，100 局/档，非最终 `balance_sim.py` 结果）：

| 玩家类型 | 中位数 | p05 | p95 | 判断 |
|---|---|---|---|---|
| 慢（2.0 点击/秒） | 4:32 | 3:52 | 5:16 | 压力档，可接受 |
| **普通（3.2 点击/秒）** | **3:20** | 2:31 | 3:55 | ✅ 达标 |
| 快（4.5 点击/秒） | 2:33 | 1:52 | 3:26 | 手速档，可接受 |

正式实现 `tools/balance_sim.py` 后，用 1000 局结果替换本表。
