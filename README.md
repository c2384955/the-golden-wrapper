# The Golden Wrapper — Winter Concert AI Project

EAP AI Foundations 个人项目：用 AI 工具设计一个原创产品，为学校 Winter Concert 做宣传 / 增强。主题为 *Charlie and the Chocolate Factory*。

产品形态：**3D 第一人称单文件网页游戏**。玩家以第一人称在巧克力工厂的夜班仓库里，从靠墙的 **50 个板条箱堆**里掀板、取出巧克力箱、搬到长桌打开，逐块或用工具成层拆出巧克力，拖托盘换成**糖纸（FOIL）**，用糖纸升级墙上的科技板，把流水线自动化，最后在巧克力堆里找出**金色糖纸**，拿到音乐会邀请函。

> v0.7 实施中：大仓库 14×10×5、50 箱堆（不是箱墙）、箱中箱 8×60=24,000、左右键新流程、第 14 个 T1 节点 Box Stack、单主窗假景深、单点准星、鼠标工程加固。稳定可玩历史仍是 M3（tag `v0.6-inspection`）；M4 暂停且未完成；人工验收未做。

| 项目 | 内容 |
|---|---|
| 课程 | EAP AI Foundations |
| 作业 | Winter Concert AI Project |
| 形式 | Individual（个人独立完成） |
| 演出信息 | 12 月 11 日 · Grand Theater（学校） |
| 主题 | Charlie and the Chocolate Factory |
| 当前阶段 | M3 已完成（tag `v0.6-inspection`）；M4 暂停；v0.7.1 代码/静态完成、Chrome/Edge 验收 HELD，见 [docs/06](docs/06-v0.7-revision-backlog.md) / [docs/10](docs/10-v0.7.1-acceptance-changes.md) |

## 文档

| 文档 | 读它来回答 |
|---|---|
| [docs/03-gdd.md](docs/03-gdd.md) | **游戏到底怎么做**：世界、操做、工序、科技树、挑战、存档、技术方案（主文档） |
| [docs/01-project.md](docs/01-project.md) | 交付什么、范围、里程碑、风险、待确认信息 |
| [docs/02-standards.md](docs/02-standards.md) | 代码/交互/文案/素材/Prompt 记录/Git/测试规范 |
| [docs/04-prompt-log.md](docs/04-prompt-log.md) | 实现阶段真实 Prompt 记录（M1–M3 已填，手工修改待用户） |
| [docs/05-handoff-prompt.md](docs/05-handoff-prompt.md) | 第一轮实现交接提示词（历史） |
| [docs/06-v0.7-revision-backlog.md](docs/06-v0.7-revision-backlog.md) | v0.7 需求、最终决策、实施状态、待办 |
| [docs/07-next-conversation-prompt.md](docs/07-next-conversation-prompt.md) | 下一轮启动提示词（入口） |
| [docs/08-mouse-diagnosis.md](docs/08-mouse-diagnosis.md) | 鼠标复现记录、工程加固、用户环境待验证 |
| [docs/09-v0.7-interface-contract.md](docs/09-v0.7-interface-contract.md) | v0.7 冻结接口/数据/API/写作用域 |
| [docs/10-v0.7.1-acceptance-changes.md](docs/10-v0.7.1-acceptance-changes.md) | v0.7.1 验收修改：带糖纸/拆纸垫、多开箱、掀板、盒内渲染、拿箱手模、save v3 |
| [docs/11-next-conversation-prompt-v0.7.2.md](docs/11-next-conversation-prompt-v0.7.2.md) | **下一对话启动提示词 v0.7.2**：物理比例/拆纸动画/箱内巧克力堆/窗外建模/冷却/拾取修复 |

## 课程要求交付 4 项

1. **最终产品**：`game/the-golden-wrapper.html` —— 单文件、离线可玩、一局 3–5 分钟
2. **Prompt log**：至少 8 条（目标 10–12 条），含至少 3 次迭代改进
3. **Design rationale**：300–400 词英文，**本人撰写**（AI 只做结构与语病检查）
4. **Presentation**：3–5 分钟英文演讲 + 现场演示

## 操作（v0.7 设计目标，代码实现后生效）

| 输入 | 作用 |
|---|---|
| 鼠标移动 | 自由转动视角（上下 ±80°）；锁定后不受屏幕边缘限制；不做光标模拟/夹取 |
| W A S D | 行走，房间内有边界，不能跳 |
| **左键** | 掀板条箱侧板 / 打开巧克力箱 / 拿取或拆巧克力 / 吃托盘裸巧克力 / 买科技 / 夺取金券 |
| **右键** | 拾取/放下巧克力箱（只在桌面放下）；按住右键拖动托盘到压机；拿箱不用拖拽 |
| 堆叠 | 默认手上 1 箱；买第 14 个 T1 节点 Box Stack 后 3 箱 |

**游戏内没有任何操作按钮**：科技升级通过墙上的实体科技板完成，提示文字出现在准星旁；准星只有一个点。

## 快速开始

M1 垂直切片完成后，最终产物双击即可运行：

```text
game/the-golden-wrapper.html    # 构建产物：单文件，双击用 Edge / Chrome 打开
```

运行时不需要联网、不需要服务器、不需要安装任何东西。开发时编辑 `src/`，运行
`python tools/build_game.py` 重新生成唯一运行文件；直接双击打开的是 `game/` 下的构建产物，不是源码。

## 目录结构

```text
EAP Project/
├─ README.md                    # 项目入口（本文件）
├─ Winter Concert AI Project.docx   # 课程原始作业 brief（只读参考）
├─ docs/
│  ├─ 01-project.md             # 项目文档 / 里程碑
│  ├─ 02-standards.md           # 代码、交互、文案、测试、Git 规范
│  ├─ 03-gdd.md                 # 游戏设计文档（v0.5.0，v0.7 设计）
│  ├─ 04-prompt-log.md          # 实现阶段真实 prompt 记录
│  ├─ 05-handoff-prompt.md      # 第一轮交接提示词（历史）
│  ├─ 06-v0.7-revision-backlog.md
│  ├─ 07-next-conversation-prompt.md
│  ├─ 08-mouse-diagnosis.md     # 鼠标诊断记录
│  └─ 09-v0.7-interface-contract.md
├─ src/                         # 开发期源码（非运行时依赖）
│  ├─ shell.html                # HTML / CSS / 覆盖层骨架
│  ├─ copy.json                 # 全部游戏内文案
│  ├─ tuning.json               # 唯一数值来源
│  ├─ core/                     # 纯规则层（不碰 THREE / DOM）
│  ├─ world/                    # 场景/箱堆/对象/交互/科技板/HUD
│  │  ├─ pile.js                # v0.7 手动 rig（箱堆/箱中箱/托盘/压机/金券）
│  │  └─ …                      # scene/objects/materials/fx/interaction/drag/board/hud
│  ├─ input/                    # 指针锁定/raw/键盘/降级
│  └─ boot.js                   # 启动与主循环/诊断覆盖层
├─ tools/                       # Python 标准库工具
│  ├─ vendor_three.py           # 下载/校验/内联 three.js r158
│  ├─ build_game.py             # 合并 src + three → game/ 单文件
│  ├─ check_copy.py             # 事实/版权/外部资源/单脚本检查
│  ├─ core_test.py              # v0.7 核心规则测试（Python 入口 + Node）
│  ├─ balance_sim.py            # 数值模拟器（v0.7 重写）
│  ├─ e2e_test.py               # M1–M3 历史浏览器验收（保留）
│  └─ e2e_v07.py                # v0.7 浏览器验收
├─ game/
│  └─ the-golden-wrapper.html   # 唯一运行时文件（构建产物）
└─ .tmp/                        # 临时构建/截图/测试证据（gitignore）
```

## 技术说明

- **3D 是硬性交付内容**：没有 2D 降级方案；遇到问题靠分级降载（像素比/粒子/箱子数/雾）与真机反复调试保帧率，不裁场景与玩法。
- **3D 引擎**：three.js **r158**（MIT 许可），构建时由 `tools/vendor_three.py` 校验并 **内联**进 HTML；运行时无任何网络请求。
- three.js `build/three.min.js` 实测 651,651 字节（SHA-256 `3b3a1c97...`）；M3 冻结验收 build 为 959,069 字节 / sha256 `623dd026…`；v0.7.1 当前集成 build 为 1,087,135 字节 / sha256 `96277dde…`（浏览器验收 **HELD**，最终 build/hash 待回填）。
- three.js r158 的 UMD 构建自带一条弃用 `console.warn`；`vendor_three.py` 只移除这一条（保留 MIT 许可头），确保控制台干净。
- **不使用物理引擎**：碰撞是矩形边界夹取 + AABB 推出，无重力、无跳跃；箱堆空箱移除碰撞。
- 无图片 / 音频 / 字体文件：场景全部为几何体 + Canvas 程序纹理；字体用系统字体；窗外景深用分层 Canvas + 预模糊 + 雾 + 视差，不用后处理。
- Python 3.13（本机系统 `python`），工具脚本只用标准库；`core_test.py` 入口为 Python，内部调用本机 Node 24 跑 core JS。
- Git 2.54，主分支 `main`。
- 环境已核实：Chrome 与 Edge 已安装；Node v24.21 / pnpm 11.28 可用；`three@0.158.0` 可从 npm / unpkg / jsdelivr 获取（构建期内联）。

## 版权与致谢原则

- 不使用原著 / 电影中的角色形象、logo、电影字体、原版票根设计
- 只使用原创设定：巧克力工厂夜班仓库、雪夜、金色糖纸
- 结局页 credits 必须写明：设计者、AI 工具与版本、three.js 版本与 MIT 许可、素材声明、"未使用受版权保护角色与美术"声明
- 详细规则见 [docs/02-standards.md](docs/02-standards.md) 第 6 节

## 状态

- [x] 产品选型（Game：3D 第一人称单场景增量游戏）
- [x] 合规性核对（3–5 分钟、3 个挑战、演出信息嵌入玩法）
- [x] 文档 v0.3（项目 / 规范 / GDD）
- [x] 文档 v0.4 实现合同（源码/构建/规则冲突同步）
- [x] 前期准备：Prompt 记录模板、新对话交接提示词、环境核查
- [x] 垂直切片（M1：可走、可看、可拆一只箱子；Chrome/Edge 130/130；tag `v0.4-vertical-slice`）
- [x] 科技板与三层挑战（M2：13 节点、C1/C2、Sugar Rush、存档/DEMO；Chrome/Edge 232/232；tag `v0.5-tech-tree`）
- [x] 检查模式与金色糖纸（M3：C1→C2→C3、金券、结局、PLAY AGAIN、DEMO；Chrome/Edge 280/280；tag `v0.6-inspection`）
- [~] M4：1920/DPR/长时/离线部分通过；QA 五连跑 WIP 失败已初步证明是 harness 时序问题；**暂停，未完成**
- [~] v0.7.1 大仓库/箱堆/带糖纸+拆纸垫/多开箱/单窗纵深/单点准星/拿箱手模/鼠标加固：**代码/静态完成，Chrome/Edge 运行验收 HELD**（需求 docs/06，增补 docs/10，合同 docs/09，鼠标 docs/08；当前 build 1,087,135 B / `96277dde…`；最终 build/hash 待浏览器验收后回填）
- [ ] Chrome/Edge v0.7 运行验收（用户账号安全事件后暂停；等待用户明确授权或自行运行）
- [ ] 真人 5 局计时与教室 fps（当前无法测，未验证）
- [ ] Prompt log 手工修改 M1/M2（用户稍后做）与最终整理
- [ ] Design rationale（本人撰写）
- [ ] 演讲排练
