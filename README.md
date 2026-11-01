# The Golden Wrapper — Winter Concert AI Project

EAP AI Foundations 个人项目：用 AI 工具设计一个原创产品，为学校 Winter Concert 做宣传/增强。主题为 *Charlie and the Chocolate Factory*。

产品形态：**3D 第一人称单文件网页游戏**。玩家在 **15×10×5 m** 巧克力工厂夜班仓库里，从 50 个板条箱堆掀板、取出巧克力箱、搬到 7.4 m 长桌倒箱，长按左键拆糖纸（**拆开 +1 FOIL**），把裸巧克力送进东墙**铁窗**（**再 +1 FOIL**），或用托盘一次倾倒；用 FOIL 买魔法自动线，最后**右键拿起桌上的 Foil Detector**实时定位金奖券（或清完 50 箱找最后一箱），拿到音乐会邀请函。

> 当前状态：**v0.7.6 完成（真实 2×2×2 板条箱 / 开箱重建 / 托盘 72 / 裸糖自动进托盘 / 手持探测器 / 明亮金券），代码/静态门禁全绿；已保存检查点 tag `v0.7.6-checkpoint`（非 release/acceptance tag）；Chrome/Edge 运行验收 HELD**。真人 5 局、教室 fps、M4、M1/M2 手工修改未做。**不是最终验收。**
> **平衡（下界模拟，非真人）**：1000×3 seeds band PASS — normal p50 **4:24.5**/p95 4:25.9、slow p95 **5:52.5**、fast p50 **3:30.7**（仅 +0.68 s 余量）、100% 完成、全清 2.90–2.94 h。未改冻结成本/前置，**不声称真人 band 达标**。
> **根因修复**：自定义 quad 的三角形 winding 曾与法线反向，`FrontSide` 在浏览器里剔除所有自定义面（用户“少面/透视”根因）；已修 418 个三角形并由 `scene_probe` 永久断言。

| 项目 | 内容 |
|---|---|
| 课程 | EAP AI Foundations |
| 作业 | Winter Concert AI Project |
| 形式 | Individual |
| 演出信息 | 11 December · Grand Theater, our school · Winter Concert · Charlie and the Chocolate Factory · Tickets: ask the concert committee |
| 当前阶段 | v0.7.6 代码/静态完成、浏览器验收 HELD；见 [docs/19](docs/19-v0.7.6-contract.md) |
| 当前 build | `game/the-golden-wrapper.html` **1,502,397 B / 25,910 lines / sha256 `2f32f94c…`**（预算 5,000,000 B） |

## 文档（当前状态）

| 文档 | 读它来回答 |
|---|---|
| [docs/19-v0.7.6-contract.md](docs/19-v0.7.6-contract.md) | **v0.7.6 合同 + 实现结果**：真实 2×2×2/开箱框架/托盘 72/自动进托盘/手持探测器/金券/winding 根因/门禁/平衡 |
| [docs/16-v0.7.4-contract.md](docs/16-v0.7.4-contract.md) | **v0.7.4 规则合同 + 结果**（v0.7.6 保留其规则/存档/布局业务约束） |
| [docs/03-gdd.md](docs/03-gdd.md) | **游戏怎么做**：世界、操作、流程、科技树、挑战、存档、技术方案（v0.7.6） |
| [docs/02-standards.md](docs/02-standards.md) | 代码/交互/文案/素材/Prompt/Git/测试规范 |
| [docs/06-v0.7-revision-backlog.md](docs/06-v0.7-revision-backlog.md) | v0.7.6 需求原话、当前决策、落点、待办 |
| [docs/04-prompt-log.md](docs/04-prompt-log.md) | 真实 Prompt 记录（M1–M3 + v0.7.1–v0.7.6；M1/M2 手工修改待用户） |
| [docs/13-history.md](docs/13-history.md) | **历史归档**：v0.1–v0.7.5、旧验收/检查点/历史浏览器记录 |
| [docs/18-next-conversation-prompt-v0.7.6.md](docs/18-next-conversation-prompt-v0.7.6.md) | 上一轮任务提示词（原文；已执行） |
| [docs/01-project.md](docs/01-project.md) | 交付、范围、里程碑、风险、待确认 |
| docs/09 / 10 / 12 / 14 / 15 / 17 | 历史合同/提示词（已被 docs/16/19 取代） |

## 课程要求交付 4 项

1. **最终产品**：`game/the-golden-wrapper.html` — 单文件、离线可玩；v0.7.6 下界模拟正常一局 ≈4:24–5:50（**不是真人 5 局数据**）
2. **Prompt log**：≥8 条，含 ≥3 次迭代改进
3. **Design rationale**：300–400 词英文，**本人撰写**（AI 只做结构与语病检查）
4. **Presentation**：3–5 分钟英文演讲 + 现场演示

## 操作（v0.7.6）

| 输入 | 作用 |
|---|---|
| 鼠标移动 | 只转视角；上下 ±80°；锁定后不受屏幕边缘限制；不做光标模拟/夹取 |
| W A S D | 行走；房间/桌/箱堆碰撞；不能跳 |
| **左键** | 掀板、买科技、夺金券、吃裸巧克力；**手上有带纸巧克力时：瞄桌箱→倒箱优先；其他→长按 700 ms 拆整叠**；桌面关闭箱倒箱也是长按 700 ms + 1.4 s |
| **右键** | 巧克力拿起/放下（整叠）、箱内拿箱、桌面放箱、**关闭桌箱拿回手上**、裸巧克力送东墙铁窗、**按住托盘 → 拿在手上 → 松开在铁窗或桌面**、**空手右键拿起探测器 → 再右键任意位置放回** |
| 科技板 | 准星瞄节点 + 左键买；世界内无按钮 |
| 探测器 | 桌上是固定黄铜道具；空手右键拿起，相机右下完整表盘+指针实时指向金券容器，HUD 常显 `DETECTOR · 箭头 · NEAR/FAR`；手持时右键其它目标先收起；暂停/失焦/CONTINUE 自动回桌面；不占手容量、不写存档 |

- 桌面 7.4 m；**东墙回收目标是铁窗本体**（无短传送带）；托盘右键拿起后可在铁窗释放倾倒，或放回桌面。
- 科技树 **11 节点**；C2 最低 **156** FOIL（3 个自动节点）；**基础 2 FOIL/块**；save v6（21 字段，未升版本）。
- **游戏内没有任何操作按钮**：科技升级通过墙上的实体科技板完成；准星只有单点 + 临时读条圆环。
- **v0.7.6**：板条箱 **1.20×0.82×0.50**，内部按 **2×2×2** 摆 **8 个全尺寸巧克力箱**（0.572×0.378×0.222，含盖）；开箱是**完整框架**，拆下的前板/顶盖作为实体落在堆脚；托盘 **72**（6×4×3）；手上裸巧克力**自动进托盘**；金券明显明亮金色。
- v0.7.5 保留：铁窗直选/托举手提/开顶巧克力箱/金券箱外安全位/魔法光点载体无魔法手。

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
│  ├─ 09/10/11/12/13/14/15/17/18（历史/归档/上一轮提示词）
│  ├─ 16-v0.7.4-contract.md（规则合同）
│  └─ 19-v0.7.6-contract.md（当前合同+结果）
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

## 测试（v0.7.6 真实结果）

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
```

| 门禁 | 结果（2026-11-01，build `2f32f94c…`） |
|---|---|
| build | 1,502,397 B / sha256 `2f32f94c15da33ddc6aef7d4e01909b005a3328dde4bc9b2b3101fca756a9dfc`；25,910 lines；1 inline script、0 external；预算 5,000,000 B |
| check_copy | OK：11 节点 / 50×8×60 / save v6 / 2 FOIL / C1 15 / C2 156 / 7.4 m / 铁窗目标 / crate 1.20×0.82×0.50 2×2×2 / tray 72 / handheld detector |
| core_test | **655 pass / 0 fail / 0 skip**（27 groups；含 autoDepositHeldBare、1000-op 守恒 fuzz） |
| select_test | **163 pass / 0 fail**（9 groups；含 crate-box 物理槽 presence） |
| automation_test | **339 pass / 0 fail**（13 groups） |
| interaction_test | **300/300 checks，25/25 groups PASS**（含手持探测器、裸糖自动进托盘、手托/铁窗释放） |
| scene_probe | **728/728 checks，26/26 groups PASS**（含真实 2×2×2、开箱框架/板件、crate_visibility、tray_72、detector_hand、golden_bright、严格 winding） |
| e2e_v07 --static-only | **49 pass / 0 fail / 0 skip** |
| balance_sim 1000×3 | **band PASS（下界模型）**：normal 4:24.5/4:25.9；slow 5:50.3/5:52.5；fast 3:30.7/3:31.6；100% 完成；全清 2.90–2.94 h。**不是真人 5 局证据** |
| 浏览器运行（Chrome/Edge） | **未跑 / HELD**：1280×720、console、断网、FPS、C1–C3、真实 2×2×2/托盘 72/手持探测器/金券亮度由用户手动验证 |

`tools/soft_render.py` 是无浏览器软件审查渲染（real three.js + Canvas stub + 纯 JS 光栅器），只用于截图检查模型/动画，不是浏览器验收；它不做背面剔除，所以不能证明 winding 修复（由 scene_probe 的三角形叉积断言证明）。

**不声称**：真人 5 局、教室 fps、M4、M1/M2 手工修改、Chrome/Edge 运行验收；浏览器无关 probe/static 通过不等于最终验收；下界 4:24.5 不是真人 band 达标。

## 技术说明

- **3D 是硬性交付内容**：无 2D 降级；遇性能问题靠像素比/粒子/雾分级降载，不裁场景与玩法。
- **three.js r158**（MIT）构建时由 `tools/vendor_three.py` 校验并内联；运行时零网络。实测 three.min.js 651,651 B / SHA-256 `3b3a1c97…`。
- **单文件预算 5,000,000 B**（用户 2026-11-01 批准；不压缩/不 gzip）；当前 v0.7.6 build 1,502,397 B。构建时只删除整行源码注释，源码保留完整注释。
- **不使用物理引擎**：碰撞是矩形边界夹取 + AABB 推出；倒箱/糖纸/托盘/开箱板件/魔法自动线全部脚本化 tween。
- 无图片/音频/字体文件：几何体 + Canvas 程序纹理；系统字体；主窗外为远层 Canvas + 低多边形 3D 场景 + 雾/雪/视差；东墙窗口为**铁窗框/窗扇 + 黑渐变蒙版**，无短传送带、无墙外模型。
- 渲染预算：mesh ≤130、draw ≤120、三角面 <60k、可见巧克力 ≤**870**；无 24,000 mesh。v0.7.6 场景总三角形约 57,582。
- v0.7.6 真实 2×2×2 使用每箱 1 个 InstancedMesh（稳定实例 ID，容量 400 隐藏槽 scale 0.001）+ 1 个开壳 InstancedMesh + 前板/盖/前板标签 InstancedMesh；不增加 50×8 个独立 draw call。
- **自定义几何 winding**：所有手写三角形与法线同向（CCW），side FrontSide；禁止 DoubleSide 掩盖；QA 断言三角形叉积·法线 > 0。
- 自动线：真实扣库存、同一批对象、阶段 1/2/3、按块事务、玩家可抢、金券保护；不新增机械臂/机器人。
- 手持探测器复用同一 detector group（0 新增 draw call），不写存档、不占手容量。
- Python 3.13 + Node 24；工具脚本只用标准库（soft_render 使用 Node zlib 输出 PNG）。

## 版权与致谢原则

- 不使用原著/电影中的角色形象、logo、电影字体、原版票根设计；只使用原创设定：巧克力工厂夜班仓库、雪夜、金色糖纸。
- 结局页 credits 写明：设计者、AI 工具与版本、three.js 版本与 MIT 许可、素材声明、"未使用受版权保护角色与美术"声明、字体声明。
- 详细规则见 [docs/02-standards.md](docs/02-standards.md) 第 6 节。

## 状态

- [x] 产品选型、合规核对、文档基线（3D 第一人称/单文件/无按钮/单货币）
- [x] M1/`v0.4-vertical-slice`、M2/`v0.5-tech-tree`、M3/`v0.6-inspection`
- [x] v0.7.1 / v0.7.3 / v0.7.5 / v0.7.6 检查点（`v0.7.6-checkpoint` 为本轮阶段检查点）
- [x] v0.7.4 规则/自动线/save v6/探测器；build 1,396,815 B / `d48e52b9…`
- [x] v0.7.5 视觉/交互相位；build 1,446,840 B / `13f538cc…`
- [x] v0.7.6 真实 2×2×2、开箱完整框架、winding 根因、托盘 72、裸糖自动进托盘、手持探测器、明亮金券；build 1,502,397 B / `2f32f94c…`；浏览器无关门禁全绿；已保存检查点 tag
- [ ] Chrome/Edge 运行验收（HELD；用户手动或授权后进行）
- [ ] 真人 5 局、教室 fps、M4、M1/M2 手工修改（未做，不声称）
- [ ] 真实玩家数据确认 4–6 分钟 band（下界 4:24.5，非真人证明）
- [ ] Design rationale（本人撰写）、演讲排练
- [ ] 通过运行验收后再决定 release tag（checkpoint tag 不是最终验收）
