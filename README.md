# The Golden Wrapper — Winter Concert AI Project

EAP AI Foundations 个人项目：用 AI 工具设计一个原创产品，为学校 Winter Concert 做宣传/增强。主题为 *Charlie and the Chocolate Factory*。

产品形态：**3D 第一人称单文件网页游戏**。玩家在 **15×10×5 m** 巧克力工厂夜班仓库里，从 50 个板条箱堆掀板、取出巧克力箱、搬到长桌倒箱，右键拿巧克力、长按左键拆糖纸，拆开的巧克力自动进回收托盘，再把托盘拖到东墙传送带窗口换 **FOIL**；最后在巧克力堆里找出金色糖纸。

> 当前状态：**v0.7.3 代码/静态完成，Chrome/Edge 运行验收 HELD**。真人 5 局、教室 fps、M4、M1/M2 手工修改未做。**不是最终验收，未打新 tag。**
> **原 3–5 分钟目标未达成**：normal ≈5:16、slow ≈7:03、fast ≈4:07（模拟下界；集成测量 5:27/7:18/4:15）。用户 2026-10-31 知情选择保留 156 FOIL 经济。

| 项目 | 内容 |
|---|---|
| 课程 | EAP AI Foundations |
| 作业 | Winter Concert AI Project |
| 形式 | Individual |
| 演出信息 | 11 December · Grand Theater, our school · Winter Concert · Charlie and the Chocolate Factory · Tickets: ask the concert committee |
| 当前阶段 | v0.7.3 代码/静态完成、浏览器验收 HELD；见 [docs/06](docs/06-v0.7-revision-backlog.md) |
| 当前 build | `game/the-golden-wrapper.html` **1,234,597 B / sha256 `bf41db00…`** |

## 文档（当前状态）

| 文档 | 读它来回答 |
|---|---|
| [docs/03-gdd.md](docs/03-gdd.md) | **游戏怎么做**：世界、操作、流程、科技树、挑战、存档、技术方案（v0.7.3） |
| [docs/14-v0.7.3-contract.md](docs/14-v0.7.3-contract.md) | **v0.7.3 冻结实现合同**：布局/数值/数据 v5/目标/测试 |
| [docs/15-next-conversation-prompt-v0.7.4.md](docs/15-next-conversation-prompt-v0.7.4.md) | **下一轮 v0.7.4 提示词**（魔法自动化/2 糖纸/短传送带窗口；待执行） |
| [docs/06-v0.7-revision-backlog.md](docs/06-v0.7-revision-backlog.md) | v0.7.3 需求原话、当前决策、落点、待办 |
| [docs/04-prompt-log.md](docs/04-prompt-log.md) | 真实 Prompt 记录（M1–M3 + v0.7.1–v0.7.3；M1/M2 手工修改待用户） |
| [docs/13-history.md](docs/13-history.md) | **历史归档**：v0.1–v0.7.2、旧验收/检查点/历史浏览器记录 |
| [docs/02-standards.md](docs/02-standards.md) | 代码/交互/文案/素材/Prompt/Git/测试规范 |
| [docs/01-project.md](docs/01-project.md) | 交付、范围、里程碑、风险、待确认 |
| [docs/09](docs/09-v0.7-interface-contract.md) / [docs/10](docs/10-v0.7.1-acceptance-changes.md) / [docs/12](docs/12-v0.7.2-contract.md) | 历史合同（已被 docs/14 取代） |
| [docs/08-mouse-diagnosis.md](docs/08-mouse-diagnosis.md) | 鼠标诊断记录（已停止排查；只保留工程加固） |

## 课程要求交付 4 项

1. **最终产品**：`game/the-golden-wrapper.html` — 单文件、离线可玩；正常一局约 5:16–5:27（**超出 3–5 分钟目标，用户已知情接受**）
2. **Prompt log**：≥8 条，含 ≥3 次迭代改进
3. **Design rationale**：300–400 词英文，**本人撰写**（AI 只做结构与语病检查）
4. **Presentation**：3–5 分钟英文演讲 + 现场演示

## 操作（v0.7.3）

| 输入 | 作用 |
|---|---|
| 鼠标移动 | 只转视角；上下 ±80°；锁定后不受屏幕边缘限制；不做光标模拟/夹取 |
| W A S D | 行走；房间/桌/箱堆碰撞；不能跳 |
| **左键** | 掀板（无撬棍 4 下/有撬棍 1 下）、买科技、夺金券、吃裸巧克力；**手上有带纸巧克力时长按 700ms 拆整叠**（准星圆环） |
| **右键** | 巧克力拿起/放下（整叠）、箱内拿箱、桌面放箱、关闭箱倒箱、裸巧克力送传送带、**按住拖拽托盘** |
| 工具 | Crowbar 12、Recycle Tray 12、Stack I/II/III 18/45/90（容量 2/4/6） |

- 桌面右→左：箱位 → 工作区 → 托盘 → 传送 dock（东墙舱门）。
- 科技树 14 节点；C2 最低 156 FOIL；单货币 FOIL，1 巧克力 = 1 FOIL。
- **游戏内没有任何操作按钮**：科技升级通过墙上的实体科技板完成；准星只有单点 + 临时读条圆环。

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
│  ├─ 11-next-conversation-prompt-v0.7.2.md（历史）
│  ├─ 12-v0.7.2-contract.md（历史）
│  ├─ 13-history.md（历史归档）
│  └─ 14-v0.7.3-contract.md（当前合同）
├─ src/
│  ├─ shell.html / copy.json / tuning.json（v5）
│  ├─ core/ state/economy/challenges/hunt/save/select
│  ├─ world/ materials/scene/objects/pile/fx/board/interaction/drag/hud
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

## 测试（v0.7.3 真实结果）

```text
python tools/build_game.py
python tools/check_copy.py
python tools/core_test.py
python tools/select_test.py
python tools/interaction_test.py
python tools/balance_sim.py --runs 1000
python tools/e2e_v07.py --static-only
```

| 门禁 | 结果（2026-10-31，build `bf41db00…`） |
|---|---|
| build | 1,234,597 B / sha256 `bf41db00ddcd58b783d06eabee7236c114e6f8d66fb2f09c21e1e3eae813e10c`；单 inline script、0 external script |
| check_copy | OK：14 节点 / 50×8×60 / save v5 / 10×6 堆 / tray 24 / C2 156 / 预算 |
| core_test | **523 pass / 0 fail**（25 groups；1000-op 守恒 fuzz） |
| select_test | **113 pass / 0 fail**（8 groups） |
| interaction_test | **69/69 checks，11/11 groups PASS** |
| e2e_v07 --static-only | **32 pass / 0 fail / 0 skip** |
| 真实集成审计（scene+rig+interaction+core） | **43/43** |
| balance_sim（模拟下界） | **PASS**（rebaselined）：normal 5:15.6 / p95 5:21.5；slow 7:03.2 / p95 7:09.7；fast 4:07.0；100% 完成；**3–5 分钟目标未达成** |
| 浏览器运行（Chrome/Edge） | **未跑 / HELD**：1280×720、console、断网、FPS、C1–C3 等由用户手动验证 |

**不声称**：真人 5 局、教室 fps、M4、M1/M2 手工修改、Chrome/Edge 运行验收；自动/静态通过不等于最终验收；5:27 不是 3–5 分钟达标。

## 技术说明

- **3D 是硬性交付内容**：无 2D 降级；遇性能问题靠像素比/粒子/雾分级降载，不裁场景与玩法。
- **three.js r158**（MIT）构建时由 `tools/vendor_three.py` 校验并内联；运行时零网络。实测 three.min.js 651,651 B / SHA-256 `3b3a1c97…`。
- **单文件预算 1,250,000 B**；当前 1,234,597 B，余约 15.4 KB。构建时只删除整行源码注释，源码保留完整注释。
- **不使用物理引擎**：碰撞是矩形边界夹取 + AABB 推出；倒箱/糖纸/托盘/传送带全部脚本化 tween。
- 无图片/音频/字体文件：几何体 + Canvas 程序纹理；系统字体；窗外为远层 Canvas + 低多边形 3D 场景 + 雾/雪/视差；东墙工业舱门 + 服务巷道。
- 渲染预算：mesh ≤130、draw ≤120、三角面 <60k、可见巧克力 ≤822；无 24,000 mesh。
- Python 3.13 + Node 24；工具脚本只用标准库。
- 环境：Chrome/Edge 已安装；Node v24 / pnpm 可用；`three@0.158.0` 构建期内联。

## 版权与致谢原则

- 不使用原著/电影中的角色形象、logo、电影字体、原版票根设计；只使用原创设定：巧克力工厂夜班仓库、雪夜、金色糖纸。
- 结局页 credits 写明：设计者、AI 工具与版本、three.js 版本与 MIT 许可、素材声明、"未使用受版权保护角色与美术"声明、字体声明。
- 详细规则见 [docs/02-standards.md](docs/02-standards.md) 第 6 节。

## 状态

- [x] 产品选型、合规核对、文档基线（3D 第一人称/单文件/无按钮/单货币）
- [x] M1/`v0.4-vertical-slice`、M2/`v0.5-tech-tree`、M3/`v0.6-inspection`
- [x] v0.7.1 检查点 `v0.7.1-checkpoint`（build 1,087,135 B / `96277dde…`）
- [x] v0.7.2 代码/静态（物理比例、倒箱堆、拆糖动画、窗外 3D、去冷却、遮挡拾取；build 1,243,080 B / `99c84f11…`）
- [x] v0.7.3 代码/静态：右→左流程、传送带舱门、单托盘/自动放置、右键拿放+长按、堆叠、撬棍、选中代理、save v5；build 1,234,597 B / `bf41db00…`
- [ ] Chrome/Edge 运行验收（HELD；用户手动或授权后进行）
- [ ] 真人 5 局、教室 fps、M4、M1/M2 手工修改（未做，不声称）
- [ ] Design rationale（本人撰写）、演讲排练
- [ ] 通过运行验收后再决定新 tag（本轮不打）
