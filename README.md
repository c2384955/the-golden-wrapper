# The Golden Wrapper — Winter Concert AI Project

EAP AI Foundations 个人项目：用 AI 工具设计一个原创产品，为学校 Winter Concert 做宣传 / 增强。主题为 *Charlie and the Chocolate Factory*。

产品形态：**3D 第一人称单文件网页游戏**。玩家在 **15×10×5 m** 的巧克力工厂夜班仓库里，从靠西墙的 **50 个板条箱堆**里掀板、取出巧克力箱、搬到长桌放下，**右键倒箱**让箱内 **60 块**（3×2×10）巧克力在桌面堆成一堆，再**逐块右键拖拽**到拆纸垫/托盘、拆掉糖纸，拖托盘到压机换成**糖纸（FOIL）**，用糖纸在墙上的科技板上升级、自动化，最后在巧克力堆里找出**金色糖纸**，拿到音乐会邀请函。

> 当前状态：**v0.7.2 代码/静态完成，Chrome/Edge 运行验收 HELD**（用户账号安全事件后默认不启动浏览器，等待用户手动或明确授权一个既有/持久 profile）。真人 5 局、教室 fps、M4、M1/M2 手工修改未做。**不是最终验收，未打新 tag。**

| 项目 | 内容 |
|---|---|
| 课程 | EAP AI Foundations |
| 作业 | Winter Concert AI Project |
| 形式 | Individual（个人独立完成） |
| 演出信息 | 11 December · Grand Theater, our school · Winter Concert · Charlie and the Chocolate Factory · Tickets: ask the concert committee |
| 当前阶段 | v0.7.2 代码/静态完成、浏览器验收 HELD；M4 暂停；见 [docs/06](docs/06-v0.7-revision-backlog.md) |
| 当前 build | `game/the-golden-wrapper.html` **1,243,080 B / sha256 `99c84f11…`** |

## 文档（当前状态）

| 文档 | 读它来回答 |
|---|---|
| [docs/03-gdd.md](docs/03-gdd.md) | **游戏怎么做**：世界、操作、工序、科技树、挑战、存档、技术方案（v0.6.0，v0.7.2 当前） |
| [docs/12-v0.7.2-contract.md](docs/12-v0.7.2-contract.md) | **v0.7.2 冻结实现合同**：尺寸/布局/数据 v4/目标/冷却/窗外/测试 |
| [docs/06-v0.7-revision-backlog.md](docs/06-v0.7-revision-backlog.md) | v0.7 需求原话、当前决策、落点、待办 |
| [docs/04-prompt-log.md](docs/04-prompt-log.md) | 真实 Prompt 记录（M1–M3 + v0.7.1 + v0.7.2；M1/M2 手工修改待用户） |
| [docs/13-history.md](docs/13-history.md) | **历史归档**：v0.1–v0.5.1 变更、v0.7.1 验收/检查点、历史浏览器/balance 记录 |
| [docs/02-standards.md](docs/02-standards.md) | 代码/交互/文案/素材/Prompt/Git/测试规范 |
| [docs/01-project.md](docs/01-project.md) | 交付、范围、里程碑、风险、待确认 |
| [docs/09](docs/09-v0.7-interface-contract.md) / [docs/10](docs/10-v0.7.1-acceptance-changes.md) | v0.7 / v0.7.1 历史合同（已被 docs/12 覆盖） |
| [docs/08-mouse-diagnosis.md](docs/08-mouse-diagnosis.md) | 鼠标诊断记录（用户已要求停止排查；只保留工程加固） |

## 课程要求交付 4 项

1. **最终产品**：`game/the-golden-wrapper.html` — 单文件、离线可玩、一局 3–5 分钟
2. **Prompt log**：≥8 条（目标 10–12），含 ≥3 次迭代改进
3. **Design rationale**：300–400 词英文，**本人撰写**（AI 只做结构与语病检查）
4. **Presentation**：3–5 分钟英文演讲 + 现场演示

## 操作（v0.7.2）

| 输入 | 作用 |
|---|---|
| 鼠标移动 | 只转视角；上下 ±80°；锁定鼠标后不受屏幕边缘限制；不做光标模拟/夹取 |
| W A S D | 行走；有房间/桌/箱堆碰撞；不能跳 |
| **左键** | 掀板条箱侧板 → 拿箱 → 拆纸垫拆糖纸 → 吃托盘裸巧克力 → 买科技 → 夺取金券 |
| **右键** | 箱内拿箱 / 桌面放箱；**关闭箱右键倒箱成堆**；**堆中巧克力按住拖拽到拆纸垫/托盘/回堆**；按住拖托盘到压机 |
| 工具 | Tongs：1 块直接拖入托盘自动拆；Peeler：6 块一次；Work Gloves 动画 ×0.6；Box Stack 手上 1→3 |

**游戏内没有任何操作按钮**：科技升级通过墙上的实体科技板完成，提示文字出现在准星旁；准星只有一个点。

## 快速开始

```text
game/the-golden-wrapper.html    # 双击用 Edge / Chrome 打开（file:// 可用，无需联网）
```

开发时编辑 `src/`，运行 `python tools/build_game.py` 重新生成唯一运行文件。直接双击打开的是 `game/` 下的构建产物，不是源码。

## 目录结构（当前）

```text
EAP Project/
├─ README.md
├─ docs/
│  ├─ 01-project.md / 02-standards.md / 03-gdd.md
│  ├─ 04-prompt-log.md / 05-handoff-prompt.md
│  ├─ 06-v0.7-revision-backlog.md / 07-next-conversation-prompt.md
│  ├─ 08-mouse-diagnosis.md
│  ├─ 09-v0.7-interface-contract.md（历史）
│  ├─ 10-v0.7.1-acceptance-changes.md（历史）
│  ├─ 11-next-conversation-prompt-v0.7.2.md
│  ├─ 12-v0.7.2-contract.md（当前合同）
│  └─ 13-history.md（历史归档）
├─ src/
│  ├─ shell.html / copy.json / tuning.json（v4）
│  ├─ core/ state/economy/challenges/hunt/save/select
│  ├─ world/ materials/scene/objects/pile/fx/interaction/drag/board/hud
│  ├─ input/input.js
│  └─ boot.js
├─ tools/
│  ├─ vendor_three.py / build_game.py / check_copy.py
│  ├─ core_test.py / select_test.py / interaction_test.py
│  ├─ balance_sim.py
│  ├─ e2e_test.py（M1–M3 历史）/ e2e_v07.py（v0.7 浏览器验收；HELD）
├─ game/the-golden-wrapper.html   # 唯一运行时文件
└─ .tmp/                          # 临时构建/测试证据（gitignore）
```

## 测试（v0.7.2 真实结果）

```text
python tools/build_game.py
python tools/check_copy.py
python tools/core_test.py
python tools/select_test.py
python tools/interaction_test.py
python tools/balance_sim.py --runs 1000
python tools/e2e_v07.py --static-only
```

| 门禁 | 结果（2026-10-31，build `99c84f11…`） |
|---|---|
| build | 1,243,080 B / sha256 `99c84f11e9749d21a6e512f930b1c3eafa53452796a108f11b5243873c9a1ecf`；单 inline script、0 external script |
| check_copy | OK：14 节点 / 50×8×60 / save v4 / heap 60 / pad 12 / tray 24 / room 15×10×5 / cursor guards 12 |
| core_test | **605 pass / 0 fail**（26 groups；1000 次随机操作守恒 fuzz 0 违规） |
| select_test | **122 pass / 0 fail**（8 groups） |
| interaction_test | **138/138 checks，9/9 groups PASS**（1 帧去重/同帧派发/倒箱只锁槽/压机不锁全局/拖拽/遮挡/QA 字段） |
| e2e_v07 --static-only | **29 pass / 0 fail / 0 skip** |
| balance_sim（模拟下界，非真人） | **PASS**：normal p50 **3:36** / p95 3:39；slow p95 4:35；fast p50 2:57 |
| 浏览器运行（Chrome/Edge） | **未跑 / HELD**：1280×720 无滚动、console、断网、FPS、C1–C3 等由用户手动验证 |

**不声称**：真人 5 局、教室 fps、M4、M1/M2 手工修改、Chrome/Edge 运行验收；自动/静态通过不等于最终验收。

## 技术说明

- **3D 是硬性交付内容**：无 2D 降级；遇性能问题靠像素比/粒子/雾分级降载，不裁场景与玩法。
- **three.js r158**（MIT）构建时由 `tools/vendor_three.py` 校验并内联；运行时零网络。实测 three.min.js 651,651 B / SHA-256 `3b3a1c97…`。
- **单文件预算 1,250,000 B**（v0.7.2 上调；当前 1,243,080 B，留约 6.9 KB）。
- **不使用物理引擎**：碰撞是矩形边界夹取 + AABB 推出；倒箱/糖纸/拖拽/压机全部脚本化 tween。
- 无图片/音频/字体文件：几何体 + Canvas 程序纹理；系统字体；窗外为远层 Canvas + 低多边形 3D 场景（近/中/远）+ 雾/雪/视差，无后处理/实时阴影。
- 渲染预算：mesh ≤130、draw ≤120、三角面 <60k、可见巧克力 ≤342（5×60 堆 + 12 垫 + 24 托 + 6 手持）；无 24,000 mesh。
- Python 3.13 + Node 24；工具脚本只用标准库。
- 环境：Chrome/Edge 已安装；Node v24 / pnpm 可用；`three@0.158.0` 可构建期内联。

## 版权与致谢原则

- 不使用原著/电影中的角色形象、logo、电影字体、原版票根设计；只使用原创设定：巧克力工厂夜班仓库、雪夜、金色糖纸。
- 结局页 credits 写明：设计者、AI 工具与版本、three.js 版本与 MIT 许可、素材声明、"未使用受版权保护角色与美术"声明、字体声明。
- 详细规则见 [docs/02-standards.md](docs/02-standards.md) 第 6 节。

## 状态

- [x] 产品选型、合规核对、文档基线（3D 第一人称/单文件/无按钮/单货币）
- [x] M1/`v0.4-vertical-slice`、M2/`v0.5-tech-tree`、M3/`v0.6-inspection`
- [x] v0.7.1 检查点 `v0.7.1-checkpoint`（build 1,087,135 B / `96277dde…`）
- [x] v0.7.2 代码/静态：物理比例、倒箱成堆/逐块拖拽、拆糖动画、窗外 3D、去冷却、遮挡拾取；save v4；build 1,243,080 B / `99c84f11…`
- [ ] Chrome/Edge 运行验收（HELD；用户手动或授权后进行）
- [ ] 真人 5 局、教室 fps、M4、M1/M2 手工修改（未做，不声称）
- [ ] Design rationale（本人撰写）、演讲排练
- [ ] 通过运行验收后再决定新 tag（本轮不打）
