# The Golden Wrapper — Winter Concert AI Project

EAP AI Foundations 个人项目：用 AI 工具设计一个原创产品，为学校 Winter Concert 做宣传/增强。主题为 *Charlie and the Chocolate Factory*。

产品形态：**3D 第一人称单文件网页游戏**。玩家在 **15×10×5 m** 巧克力工厂夜班仓库里，从 50 个板条箱堆掀板、取出巧克力箱、搬到 7.4 m 长桌倒箱，长按左键拆糖纸（**拆开 +1 FOIL**），把裸巧克力送进东墙**铁窗**（**再 +1 FOIL**），或用托盘一次倾倒；用 FOIL 买魔法自动线，最后用桌上的 **Foil Detector** 定位浅层金券（或清完 50 箱找最后一箱），拿到音乐会邀请函。

> 当前状态：**v0.7.5 视觉/交互相位优化完成，代码/静态门禁全绿；已保存检查点 tag `v0.7.5-checkpoint`（非 release/acceptance tag）；Chrome/Edge 运行验收 HELD**。真人 5 局、教室 fps、M4、M1/M2 手工修改未做。**不是最终验收。**
> **平衡 band 未达成**：lower-bound 模拟 normal p50 **3:46.1**、fast **3:03.0**（目标 4:00–6:00 / fast ≥3:30）；normal p95、slow p95、100% 完成、全清 2.8–3.3 h 达标。未改冻结成本/前置，未伪造 PASS。

| 项目 | 内容 |
|---|---|
| 课程 | EAP AI Foundations |
| 作业 | Winter Concert AI Project |
| 形式 | Individual |
| 演出信息 | 11 December · Grand Theater, our school · Winter Concert · Charlie and the Chocolate Factory · Tickets: ask the concert committee |
| 当前阶段 | v0.7.5 代码/静态完成、浏览器验收 HELD；见 [docs/17](docs/17-v0.7.5-polish-contract.md) |
| 当前 build | `game/the-golden-wrapper.html` **1,446,840 B / sha256 `13f538cc…`** |

## 文档（当前状态）

| 文档 | 读它来回答 |
|---|---|
| [docs/18-next-conversation-prompt-v0.7.6.md](docs/18-next-conversation-prompt-v0.7.6.md) | **下一轮任务提示词**：板条箱 2×2×2/开箱建模/托盘 72/手持探测器/金券亮度 |
| [docs/17-v0.7.5-polish-contract.md](docs/17-v0.7.5-polish-contract.md) | **v0.7.5 视觉/动画优化合同 + 实现结果**：删传送带/铁窗目标/托举手提/8 箱/开顶箱/金券外置/光点载体/测试 |
| [docs/16-v0.7.4-contract.md](docs/16-v0.7.4-contract.md) | **v0.7.4 规则合同 + 结果**（v0.7.5 保留其规则/存档/布局业务约束） |
| [docs/03-gdd.md](docs/03-gdd.md) | **游戏怎么做**：世界、操作、流程、科技树、挑战、存档、技术方案（v0.7.5） |
| [docs/02-standards.md](docs/02-standards.md) | 代码/交互/文案/素材/Prompt/Git/测试规范 |
| [docs/06-v0.7-revision-backlog.md](docs/06-v0.7-revision-backlog.md) | v0.7.4/v0.7.5 需求原话、当前决策、落点、待办 |
| [docs/04-prompt-log.md](docs/04-prompt-log.md) | 真实 Prompt 记录（M1–M3 + v0.7.1–v0.7.5；M1/M2 手工修改待用户） |
| [docs/13-history.md](docs/13-history.md) | **历史归档**：v0.1–v0.7.4、旧验收/检查点/历史浏览器记录 |
| [docs/15-next-conversation-prompt-v0.7.4.md](docs/15-next-conversation-prompt-v0.7.4.md) | 上一轮任务提示词（原文；已执行） |
| [docs/01-project.md](docs/01-project.md) | 交付、范围、里程碑、风险、待确认 |
| docs/09 / 10 / 12 / 14 | 历史合同（已被 docs/16/17 取代） |

## 课程要求交付 4 项

1. **最终产品**：`game/the-golden-wrapper.html` — 单文件、离线可玩；v0.7.4 正常一局 lower-bound ≈3:46–5:20（**4–6 分钟 band 未被下界证明，真人未测**）
2. **Prompt log**：≥8 条，含 ≥3 次迭代改进
3. **Design rationale**：300–400 词英文，**本人撰写**（AI 只做结构与语病检查）
4. **Presentation**：3–5 分钟英文演讲 + 现场演示

## 操作（v0.7.5）

| 输入 | 作用 |
|---|---|
| 鼠标移动 | 只转视角；上下 ±80°；锁定后不受屏幕边缘限制；不做光标模拟/夹取 |
| W A S D | 行走；房间/桌/箱堆碰撞；不能跳 |
| **左键** | 掀板、买科技、夺金券、吃裸巧克力；**手上有带纸巧克力时：瞄桌箱→倒箱优先；其他→长按 700 ms 拆整叠**；桌面关闭箱倒箱也是长按 700 ms + 1.4 s |
| **右键** | 巧克力拿起/放下（整叠）、箱内拿箱、桌面放箱、**关闭桌箱拿回手上**、裸巧克力送东墙铁窗、**按住托盘 → 拿在手上 → 松开在铁窗或桌面** |
| 科技板 | 准星瞄节点 + 左键买；世界内无按钮 |
| 探测器 | 准星看探测器时 HUD 显示大致方位箭头 + NEAR/FAR；无按钮 |

- 桌面 7.4 m；**东墙短传送带已删除**，回收目标是**铁窗本体**（窗框/窗扇/窗洞代理都可瞄）；托盘右键拿起后可在铁窗释放倾倒，或放回桌面。
- 科技树 **11 节点**；C2 最低 **156** FOIL（3 个自动节点）；**基础 2 FOIL/块**；save v6。
- **游戏内没有任何操作按钮**：科技升级通过墙上的实体科技板完成；准星只有单点 + 临时读条圆环。
- v0.7.5 视觉：板条箱打开后 **8 个箱子全部可见**（4×2 展示）；巧克力箱改为**开顶托盘 + 后铰链盖**；金券总在桌面安全位**箱外出现**；魔法改为**光点 + 巧克力/箱子模型载体**，无魔法手；托盘倾倒从实际盘沿出发。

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
│  ├─ 09/10/11/12/13/14（历史/归档）
│  ├─ 15-next-conversation-prompt-v0.7.4.md（上一轮提示词）
│  ├─ 16-v0.7.4-contract.md（规则合同）
│  └─ 17-v0.7.5-polish-contract.md（当前合同+结果）
├─ src/
│  ├─ shell.html / copy.json / tuning.json（v6）
│  ├─ core/ state/golden/automation/economy/challenges/save/select
│  ├─ world/ materials/scene/magic/pile/fx/board/interaction/drag/hud
│  ├─ input/input.js
│  └─ boot.js
├─ tools/
│  ├─ vendor_three.py / build_game.py / check_copy.py
│  ├─ core_test.py / select_test.py / automation_test.py / interaction_test.py
│  ├─ balance_sim.py / scene_probe.py
│  ├─ soft_render.py + soft_render_worker.js（无浏览器软件审查渲染）
│  ├─ e2e_test.py（M1–M3 历史）/ e2e_v07.py（v0.7 浏览器验收；HELD）
├─ game/the-golden-wrapper.html   # 唯一运行时文件
└─ .tmp/                          # 临时构建/测试证据（gitignore）
```

## 测试（v0.7.5 真实结果）

```text
python tools/build_game.py
python tools/check_copy.py
python tools/core_test.py
python tools/select_test.py
python tools/automation_test.py
python tools/interaction_test.py
python tools/scene_probe.py
python tools/soft_render.py --all
python tools/e2e_v07.py --static-only
python tools/balance_sim.py --runs 1000
python tools/balance_sim.py --runs 1000 --policy tray-min
```

| 门禁 | 结果（2026-11-01，build `13f538cc…`） |
|---|---|
| build | 1,446,840 B / sha256 `13f538cc12450968a3cdd1c13ef9cae05aaca2f9263aff29f471f5d982ef63f2`；24,249 lines；1 inline script、0 external |
| check_copy | OK：11 节点 / 50×8×60 / save v6 / 2 FOIL / C1 15 / C2 156 / 7.4 m / 铁窗目标 / 8 箱 / 开顶箱 / 金券外置 / 无魔法手 |
| core_test | **634 pass / 0 fail / 0 skip**（26 groups；1000-op 守恒 fuzz） |
| select_test | **134 pass / 0 fail**（8 groups） |
| automation_test | **339 pass / 0 fail**（13 groups） |
| interaction_test | **186/186 checks，23/23 groups PASS**（含手托/铁窗释放/桌面回位/快速点按） |
| scene_probe | **469/469 checks，21/21 groups PASS**（含铁窗目标、8 箱可见、开顶箱、金券外置、光点载体） |
| e2e_v07 --static-only | **45 pass / 0 fail / 0 skip** |
| balance_sim 1000×3 | **band FAIL**：normal p50 3:46.1/p95 3:47.3；slow 5:20.4/5:22.4；fast 3:03.0/3:03.9；100% 完成；全清 slow 2.93 h / normal 2.91 h / fast 2.89 h（2.8–3.3 h 内） |
| 浏览器运行（Chrome/Edge） | **未跑 / HELD**：1280×720、console、断网、FPS、C1–C3 等由用户手动验证 |

`tools/soft_render.py` 是无浏览器软件审查渲染（real three.js + Canvas stub + 纯 JS 光栅器），只用于截图检查模型/动画，不是浏览器验收。

**不声称**：真人 5 局、教室 fps、M4、M1/M2 手工修改、Chrome/Edge 运行验收；浏览器无关 probe/static 通过不等于最终验收；3:46 不是 4–6 分钟 band 达标。

## 技术说明

- **3D 是硬性交付内容**：无 2D 降级；遇性能问题靠像素比/粒子/雾分级降载，不裁场景与玩法。
- **three.js r158**（MIT）构建时由 `tools/vendor_three.py` 校验并内联；运行时零网络。实测 three.min.js 651,651 B / SHA-256 `3b3a1c97…`。
- **单文件预算 5,000,000 B**（用户 2026-11-01 在 v0.7.5 检查点后把项目预算提高到 5 MB；不压缩/不 gzip）；当前 v0.7.5 build 1,446,840 B，余 3,553,160 B。v0.7.5 当时的批准上限为 1,450,000 B。构建时只删除整行源码注释，源码保留完整注释。
- **不使用物理引擎**：碰撞是矩形边界夹取 + AABB 推出；倒箱/糖纸/托盘/传送带/魔法自动线全部脚本化 tween。
- 无图片/音频/字体文件：几何体 + Canvas 程序纹理；系统字体；主窗外为远层 Canvas + 低多边形 3D 场景 + 雾/雪/视差；东墙窗口为**铁窗框/窗扇 + 黑渐变蒙版**，无短传送带、无墙外模型。
- 渲染预算：mesh ≤130、draw ≤120、三角面 <60k、可见巧克力 ≤822；无 24,000 mesh。
- v0.7.5 的 8 箱展示使用每箱 1 个 InstancedMesh + 8 个缩放盒体代理；不增加 50×8 个独立 draw call。
- 自动线：真实扣库存、同一批对象、阶段 1/2/3、按块事务、玩家可抢、金券保护；不新增机械臂/机器人。
- Python 3.13 + Node 24；工具脚本只用标准库（soft_render 使用 Node zlib 输出 PNG）。

## 版权与致谢原则

- 不使用原著/电影中的角色形象、logo、电影字体、原版票根设计；只使用原创设定：巧克力工厂夜班仓库、雪夜、金色糖纸。
- 结局页 credits 写明：设计者、AI 工具与版本、three.js 版本与 MIT 许可、素材声明、"未使用受版权保护角色与美术"声明、字体声明。
- 详细规则见 [docs/02-standards.md](docs/02-standards.md) 第 6 节。

## 状态

- [x] 产品选型、合规核对、文档基线（3D 第一人称/单文件/无按钮/单货币）
- [x] M1/`v0.4-vertical-slice`、M2/`v0.5-tech-tree`、M3/`v0.6-inspection`
- [x] v0.7.1 检查点 `v0.7.1-checkpoint`；v0.7.3 检查点 `v0.7.3-checkpoint`；v0.7.5 检查点 `v0.7.5-checkpoint`
- [x] v0.7.4 代码/静态：2 FOIL、11 节点、魔法自动线、save v6、探测器/最后一箱、7.4 m 桌 + 短带、箱子/手部修复；build 1,396,815 B / `d48e52b9…`
- [x] v0.7.5 视觉/交互相位：删短带、铁窗直选、托举手提、8 箱可见、开顶箱、金券外置、光点载体；build 1,446,840 B / `13f538cc…`；浏览器无关门禁全绿；已保存检查点 tag
- [ ] Chrome/Edge 运行验收（HELD；用户手动或授权后进行）
- [ ] 真人 5 局、教室 fps、M4、M1/M2 手工修改（未做，不声称）
- [ ] 4–6 分钟 band 需要真人数据/成本决定（lower-bound 3:46，未证明）
- [ ] Design rationale（本人撰写）、演讲排练
- [ ] v0.7.6 六项优化（见 docs/18），计划批准后实现
- [ ] 通过运行验收后再决定 release tag（checkpoint tag 不是最终验收）
