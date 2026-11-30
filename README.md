# The Golden Wrapper — Winter Concert AI Project

EAP AI Foundations 个人项目：用 AI 工具设计一个原创产品，为学校 Winter Concert 做宣传/增强。主题为 *Charlie and the Chocolate Factory*。

产品形态：**3D 第一人称单文件网页游戏**。玩家在 **15×10×5 m** 巧克力工厂夜班仓库里，从 50 个板条箱堆掀板、取出巧克力箱、搬到 7.4 m 长桌倒箱，长按左键拆糖纸（**拆开 +1 FOIL**），把裸巧克力送进东墙**铁窗**（**再 +1 FOIL**），或用托盘一次倾倒；用 FOIL 买魔法自动线，最后**右键拿起桌上的 Foil Detector**实时定位金奖券（或清完 50 箱找最后一箱），拿到音乐会邀请函。

> 当前状态：**v0.7.7 完成（自动线“隐身玩家”倒箱→从真实巧克力堆拿糖拆糖 / 金券手动拆出后放到面前查看→金光一闪→结算画面），代码/静态门禁全绿；已保存检查点 tag `v0.7.7-checkpoint`（非 release/acceptance tag）；Chrome/Edge 运行验收 HELD**。真人 5 局、教室 fps、M4、M1/M2 手工修改未做。**不是最终验收。**
> **平衡（下界模拟，非真人）**：1000×3 seeds band PASS — normal p50 **4:25.2**/p95 4:26.6、slow p95 **5:52.2**、fast p50 **3:32.0**（+2.0 s 余量）、100% 完成、全清 3.06–3.10 h。未改冻结成本/前置，**不声称真人 band 达标**。
> **v0.7.7 变更**：自动线阶段 2 不再开箱展示箱内 60 块未拆封巧克力——先把箱**倒成真实堆**（手动倒箱动画），再从**堆上拿糖拆开**（拆糖动画）；金券保持“遇金暂停、必定手动拆开”，拆出后**放到相机面前查看**，`goldenViewMs=1500` 后**金光一闪进入结算画面**；不再放桌面安全点等准星点击。
> **根因修复（v0.7.6 历史）**：自定义 quad 的三角形 winding 曾与法线反向，`FrontSide` 在浏览器里剔除所有自定义面（用户“少面/透视”根因）；已修 418 个三角形并由 `scene_probe` 永久断言。

| 项目 | 内容 |
|---|---|
| 课程 | EAP AI Foundations |
| 作业 | Winter Concert AI Project |
| 形式 | Individual |
| 演出信息 | 11 December · Grand Theater, our school · Winter Concert · Charlie and the Chocolate Factory · Tickets: ask the concert committee |
| 当前阶段 | v0.7.7 代码/静态完成、浏览器验收 HELD；见 [docs/20](docs/20-v0.7.7-contract.md)；下一轮 v0.7.8 计划见 [docs/21](docs/21-next-conversation-prompt-v0.7.8.md) |
| 当前 build | `game/the-golden-wrapper.html` **1,533,285 B / 26,833 lines / sha256 `373fd085…`**（预算 5,000,000 B） |

## 文档（当前状态）

| 文档 | 读它来回答 |
|---|---|
| [docs/21-next-conversation-prompt-v0.7.8.md](docs/21-next-conversation-prompt-v0.7.8.md) | **下一轮任务提示词（v0.7.8，待执行）**：木条板墙/钢构长桌建模 + 手机版触屏分支（摇杆/滑动/WORK/USE/长按；横屏+全屏） |
| [docs/20-v0.7.7-contract.md](docs/20-v0.7.7-contract.md) | **v0.7.7 合同 + 实现结果**：自动线倒箱→堆上拆糖（autoUnwrapStackPiece）/ 金券面前查看→自动结算 / 门禁 / 平衡 |
| [docs/19-v0.7.6-contract.md](docs/19-v0.7.6-contract.md) | **v0.7.6 合同 + 实现结果**（历史）：真实 2×2×2/开箱框架/托盘 72/自动进托盘/手持探测器/金券/winding 根因 |
| [docs/16-v0.7.4-contract.md](docs/16-v0.7.4-contract.md) | **v0.7.4 规则合同 + 结果**（v0.7.6/7 保留其规则/存档/布局业务约束） |
| [docs/03-gdd.md](docs/03-gdd.md) | **游戏怎么做**：世界、操作、流程、科技树、挑战、存档、技术方案（v0.7.7） |
| [docs/02-standards.md](docs/02-standards.md) | 代码/交互/文案/素材/Prompt/Git/测试规范 |
| [docs/06-v0.7-revision-backlog.md](docs/06-v0.7-revision-backlog.md) | v0.7.7 需求原话、当前决策、落点、待办 + v0.7.8 下一轮 |
| [docs/04-prompt-log.md](docs/04-prompt-log.md) | 真实 Prompt 记录（M1–M3 + v0.7.1–v0.7.7；M1/M2 手工修改待用户） |
| [docs/13-history.md](docs/13-history.md) | **历史归档**：v0.1–v0.7.7、旧验收/检查点/历史浏览器记录 |
| [docs/18-next-conversation-prompt-v0.7.6.md](docs/18-next-conversation-prompt-v0.7.6.md) | v0.7.6 任务提示词（原文；已执行） |
| [docs/01-project.md](docs/01-project.md) | 交付、范围、里程碑、风险、待确认 |
| docs/09 / 10 / 12 / 14 / 15 / 17 / 19 | 历史合同/提示词（业务规则以 docs/16 为准，当前以 docs/20 为准） |

## 课程要求交付 4 项

1. **最终产品**：`game/the-golden-wrapper.html` — 单文件、离线可玩；v0.7.7 下界模拟正常一局 ≈4:25–5:52（**不是真人 5 局数据**）
2. **Prompt log**：≥8 条，含 ≥3 次迭代改进
3. **Design rationale**：300–400 词英文，**本人撰写**（AI 只做结构与语病检查）
4. **Presentation**：3–5 分钟英文演讲 + 现场演示

## 操作（v0.7.7）

| 输入 | 作用 |
|---|---|
| 鼠标移动 | 只转视角；上下 ±80°；锁定后不受屏幕边缘限制；不做光标模拟/夹取 |
| W A S D | 行走；房间/桌/箱堆碰撞；不能跳 |
| **左键** | 掀板、买科技、**金券查看期间提前点击可立即结算**、吃裸巧克力；**手上有带纸巧克力时：瞄桌箱→倒箱优先；其他→长按 700 ms 拆整叠**；桌面关闭箱倒箱也是长按 700 ms + 1.4 s |
| **右键** | 巧克力拿起/放下（整叠）、箱内拿箱、桌面放箱、**关闭桌箱拿回手上**、裸巧克力送东墙铁窗、**按住托盘 → 拿在手上 → 松开在铁窗或桌面**、**空手右键拿起探测器 → 再右键任意位置放回** |
| 科技板 | 准星瞄节点 + 左键买；世界内无按钮 |
| 探测器 | 桌上是固定黄铜道具；空手右键拿起，相机右下完整表盘+指针实时指向金券容器，HUD 常显 `DETECTOR · 箭头 · NEAR/FAR`；手持时右键其它目标先收起；暂停/失焦/CONTINUE 自动回桌面；不占手容量、不写存档 |

- 桌面 7.4 m；**东墙回收目标是铁窗本体**（无短传送带）；托盘右键拿起后可在铁窗释放倾倒，或放回桌面。
- 科技树 **11 节点**；C2 最低 **156** FOIL（3 个自动节点）；**基础 2 FOIL/块**；save v6（21 字段，未升版本）。
- **游戏内没有任何操作按钮**：科技升级通过墙上的实体科技板完成；准星只有单点 + 临时读条圆环。
- **v0.7.6**：板条箱 **1.20×0.82×0.50**，内部按 **2×2×2** 摆 **8 个全尺寸巧克力箱**（0.572×0.378×0.222，含盖）；开箱是**完整框架**，拆下的前板/顶盖作为实体落在堆脚；托盘 **72**（6×4×3）；手上裸巧克力**自动进托盘**；金券明显明亮金色。
- **v0.7.7**：自动线阶段 2 像“站在桌上的隐身玩家”——先把自动搬到桌面的箱**倒成真实巧克力堆**（手动倒箱动画），再从**堆上拿糖拆开**（拆糖动画），不再打开箱子展示箱内 60 块未拆封巧克力；金券保持“遇金暂停、必定手动拆开”，拆出后**放到相机面前查看**约 1.5 s，**金光一闪进入结算画面**（提前左键可立即结算）；金券不再放桌面安全点等准星点击。
- v0.7.5 保留：铁窗直选/托举手提/开顶巧克力箱/魔法光点载体无魔法手。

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
│  ├─ 09/10/11/12/13/14/15/17/18/19（历史/归档/上一轮提示词/旧合同）
│  ├─ 16-v0.7.4-contract.md（规则合同）
│  └─ 20-v0.7.7-contract.md（当前合同+结果）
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

## 测试（v0.7.7 真实结果）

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

| 门禁 | 结果（2026-11-01，build `373fd085…`） |
|---|---|
| build | 1,533,285 B / sha256 `373fd0851b1592f66e968bece048e291fc39347288c2cee14d0dfe32d75c8b21`；26,833 lines；1 inline script、0 external；预算 5,000,000 B |
| check_copy | OK：11 节点 / 50×8×60 / save v6 / 2 FOIL / C1 15 / C2 156 / 7.4 m / 铁窗目标 / crate 1.20×0.82×0.50 2×2×2 / tray 72 / handheld detector / heap unwrap / golden front view |
| core_test | **685 pass / 0 fail / 0 skip**（28 groups；含 autoUnwrapStackPiece、autoDepositHeldBare、1000-op 守恒 fuzz） |
| select_test | **163 pass / 0 fail**（9 groups；含 crate-box 物理槽 presence） |
| automation_test | **369 pass / 0 fail**（13 groups；阶段 2 pour→unwrap-from-heap、带金保护、读档/可抢） |
| interaction_test | **335/335 checks，25/25 groups PASS**（含 claimGoldenNow、面前查看、手持探测器、自动进托盘） |
| scene_probe | **837/837 checks，26/26 groups PASS**（含 auto_unwrap_heap、golden_model 面前查看、golden_bright、严格 winding、2×2×2、tray_72、detector_hand） |
| e2e_v07 --static-only | **51 pass / 0 fail / 0 skip**（含 build 元数据、v077 golden-front/heap 标记） |
| balance_sim 1000×3 | **band PASS（下界模型）**：normal 4:25.2/4:26.6；slow 5:50.0/5:52.2；fast 3:32.0/3:32.9；100% 完成；全清 3.06–3.10 h。**不是真人 5 局证据** |
| 浏览器运行（Chrome/Edge） | **未跑 / HELD**：1280×720、console、断网、FPS、C1–C3、自动线倒箱/堆上拆糖、金券面前查看/结算由用户手动验证 |

`tools/soft_render.py` 是无浏览器软件审查渲染（real three.js + Canvas stub + 纯 JS 光栅器），只用于截图检查模型/动画，不是浏览器验收；它不做背面剔除，所以不能证明 winding 修复（由 scene_probe 的三角形叉积断言证明）。

**不声称**：真人 5 局、教室 fps、M4、M1/M2 手工修改、Chrome/Edge 运行验收；浏览器无关 probe/static 通过不等于最终验收；下界 4:25.2 不是真人 band 达标。

## 技术说明

- **3D 是硬性交付内容**：无 2D 降级；遇性能问题靠像素比/粒子/雾分级降载，不裁场景与玩法。
- **three.js r158**（MIT）构建时由 `tools/vendor_three.py` 校验并内联；运行时零网络。实测 three.min.js 651,651 B / SHA-256 `3b3a1c97…`。
- **单文件预算 5,000,000 B**（用户 2026-11-01 批准；不压缩/不 gzip）；当前 v0.7.7 build 1,533,285 B。构建时只删除整行源码注释，源码保留完整注释。
- **不使用物理引擎**：碰撞是矩形边界夹取 + AABB 推出；倒箱/糖纸/托盘/开箱板件/魔法自动线全部脚本化 tween。
- 无图片/音频/字体文件：几何体 + Canvas 程序纹理；系统字体；主窗外为远层 Canvas + 低多边形 3D 场景 + 雾/雪/视差；东墙窗口为**铁窗框/窗扇 + 黑渐变蒙版**，无短传送带、无墙外模型。
- 渲染预算：mesh ≤130、draw ≤120、三角面 <60k、可见巧克力 ≤**870**；无 24,000 mesh。v0.7.6 场景总三角形约 57,582。
- v0.7.6 真实 2×2×2 使用每箱 1 个 InstancedMesh（稳定实例 ID，容量 400 隐藏槽 scale 0.001）+ 1 个开壳 InstancedMesh + 前板/盖/前板标签 InstancedMesh；不增加 50×8 个独立 draw call。
- **自定义几何 winding**：所有手写三角形与法线同向（CCW），side FrontSide；禁止 DoubleSide 掩盖；QA 断言三角形叉积·法线 > 0。
- 自动线：真实扣库存、同一批对象、阶段 1/2/3、按块事务、玩家可抢、金券保护；v0.7.7 阶段 2 为“倒箱成真实堆 → 从堆上逐块拆”，不再开箱展示箱内存货；不新增机械臂/机器人。
- 手持探测器复用同一 detector group（0 新增 draw call），不写存档、不占手容量。
- v0.7.7 金券结算：手动拆出后 rig 把金券组放到相机空间 (0,−0.02,−0.55) 面前查看（380 ms 升起、跟随视角），boot 计时 `goldenViewMs=1500` 后调用核心 `claimGolden`，播放金光闪并进入结算；无新存档字段、无新顶层字段。
- Python 3.13 + Node 24；工具脚本只用标准库（soft_render 使用 Node zlib 输出 PNG）。

## 版权与致谢原则

- 不使用原著/电影中的角色形象、logo、电影字体、原版票根设计；只使用原创设定：巧克力工厂夜班仓库、雪夜、金色糖纸。
- 结局页 credits 写明：设计者、AI 工具与版本、three.js 版本与 MIT 许可、素材声明、"未使用受版权保护角色与美术"声明、字体声明。
- 详细规则见 [docs/02-standards.md](docs/02-standards.md) 第 6 节。

## 状态

- [x] 产品选型、合规核对、文档基线（3D 第一人称/单文件/无按钮/单货币）
- [x] M1/`v0.4-vertical-slice`、M2/`v0.5-tech-tree`、M3/`v0.6-inspection`
- [x] v0.7.1 / v0.7.3 / v0.7.5 / v0.7.6 / v0.7.7 检查点（`v0.7.7-checkpoint` 为本轮阶段检查点）
- [x] v0.7.4 规则/自动线/save v6/探测器；build 1,396,815 B / `d48e52b9…`
- [x] v0.7.5 视觉/交互相位；build 1,446,840 B / `13f538cc…`
- [x] v0.7.6 真实 2×2×2、开箱完整框架、winding 根因、托盘 72、裸糖自动进托盘、手持探测器、明亮金券；build 1,502,397 B / `2f32f94c…`
- [x] v0.7.7 自动线倒箱→堆上拆糖、金券面前查看→金光→结算；build 1,533,285 B / `373fd085…`；浏览器无关门禁全绿；已保存检查点 tag
- [ ] Chrome/Edge 运行验收（HELD；用户手动或授权后进行）
- [ ] 真人 5 局、教室 fps、M4、M1/M2 手工修改（未做，不声称）
- [ ] 真实玩家数据确认 4–6 分钟 band（下界 4:24.5，非真人证明）
- [ ] Design rationale（本人撰写）、演讲排练
- [ ] 通过运行验收后再决定 release tag（checkpoint tag 不是最终验收）
