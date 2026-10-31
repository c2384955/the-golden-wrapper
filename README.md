# The Golden Wrapper — Winter Concert AI Project

EAP AI Foundations 个人项目：用 AI 工具设计一个原创产品，为学校 Winter Concert 做宣传 / 增强。主题为 *Charlie and the Chocolate Factory*。

产品形态：**3D 第一人称单文件网页游戏**。玩家以第一人称在巧克力工厂的夜班仓库里，用准星和鼠标亲手拆箱、拆糖纸、回收巧克力，用糖纸升级墙上的科技板，把流水线自动化，最后在滑过的糖纸里找出**金色糖纸**，拿到音乐会邀请函。

| 项目 | 内容 |
|---|---|
| 课程 | EAP AI Foundations |
| 作业 | Winter Concert AI Project |
| 形式 | Individual（个人独立完成） |
| 演出信息 | 12 月 11 日 · Grand Theater（学校） |
| 主题 | Charlie and the Chocolate Factory |
| 当前阶段 | v0.6-inspection（M3 完成；M4 数值/手感/性能打磨进行中） |

## 文档

| 文档 | 读它来回答 |
|---|---|
| [docs/03-gdd.md](docs/03-gdd.md) | **游戏到底怎么做**：世界、操做、工序、科技树、挑战、存档、技术方案（主文档） |
| [docs/01-project.md](docs/01-project.md) | 交付什么、范围、里程碑、风险、待确认信息 |
| [docs/02-standards.md](docs/02-standards.md) | 代码/交互/文案/素材/Prompt 记录/Git/测试规范 |
| [docs/04-prompt-log.md](docs/04-prompt-log.md) | 实现阶段边做边填的 Prompt 记录模板 |
| [docs/05-handoff-prompt.md](docs/05-handoff-prompt.md) | 新对话开始提示词（计划模式交接用） |

## 课程要求交付 4 项

1. **最终产品**：`game/the-golden-wrapper.html` —— 单文件、离线可玩、一局 3–5 分钟
2. **Prompt log**：至少 8 条（目标 10–12 条），含至少 3 次迭代改进
3. **Design rationale**：300–400 词英文，**本人撰写**（AI 只做结构与语病检查）
4. **Presentation**：3–5 分钟英文演讲 + 现场演示

## 操作（设计目标，代码实现后生效）

| 输入 | 作用 |
|---|---|
| 鼠标移动 | 自由转动视角（上下 ±80°） |
| W A S D | 行走，房间内有边界，不能跳 |
| 准星对准 + 左键 | 执行工序：撬箱 / 取托盘 / 拆糖纸 / 吃巧克力 / 买科技 / 夺取金券 |
| 按住右键拖动 | 拖动木箱与巧克力托盘，拖不出桌面 |

**游戏内没有任何操作按钮**：科技升级通过墙上的实体科技板完成，提示文字出现在准星旁。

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
│  ├─ 03-gdd.md                 # 游戏设计文档（核心）
│  ├─ 04-prompt-log.md          # 实现阶段真实 prompt 记录
│  └─ 05-handoff-prompt.md      # 新对话交接提示词
├─ src/                         # 开发期源码（非运行时依赖）
│  ├─ shell.html                # HTML / CSS / 覆盖层骨架
│  ├─ copy.json                 # 全部游戏内文案
│  ├─ tuning.json               # 唯一数值来源
│  ├─ core/                     # 纯规则层（不碰 THREE / DOM）
│  ├─ world/                    # 3D 场景/对象/交互/科技板/HUD
│  ├─ input/                    # 指针锁定/键盘/降级
│  └─ boot.js                   # 启动与主循环
├─ tools/                       # Python 标准库工具
│  ├─ vendor_three.py           # 下载/校验/内联 three.js r158
│  ├─ build_game.py             # 合并 src + three → game/ 单文件
│  ├─ check_copy.py             # 事实/版权/外部资源/单脚本检查
│  ├─ balance_sim.py            # 数值模拟器
│  └─ e2e_test.py               # 浏览器验收测试
├─ game/
│  └─ the-golden-wrapper.html   # 唯一运行时文件（构建产物）
└─ .tmp/                        # 临时构建/截图/测试证据（gitignore）
```

## 技术说明

- **3D 是硬性交付内容**：没有 2D 降级方案；遇到问题靠分级降载（像素比/粒子/箱子数/雾）与真机反复调试保帧率，不裁场景与玩法。
- **3D 引擎**：three.js **r158**（MIT 许可），构建时由 `tools/vendor_three.py` 校验并 **内联**进 HTML；运行时无任何网络请求。
- three.js `build/three.min.js` 实测 651,651 字节（SHA-256 `3b3a1c97...`）；M3 单文件实测 **959,069 字节**，以 `tools/build_game.py` 输出为准。
- three.js r158 的 UMD 构建自带一条弃用 `console.warn`；`vendor_three.py` 只移除这一条（保留 MIT 许可头），确保控制台干净。
- **不使用物理引擎**：碰撞是矩形边界夹取 + AABB 推出，无重力、无跳跃。
- 无图片 / 音频 / 字体文件：场景全部为几何体 + Canvas 程序纹理；字体用系统字体。
- Python 3.13（本机系统 `python`），工具脚本只用标准库。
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
- [ ] 数值校准（模拟器已 PASS，真人 5 局待 M6）
- [ ] Prompt log 整理
- [ ] Design rationale（本人撰写）
- [ ] 演讲排练
