# The Golden Wrapper — Winter Concert AI Project

EAP AI Foundations 个人项目：用 AI 工具设计一个原创产品，为学校 Winter Concert 做宣传/增强。主题为 *Charlie and the Chocolate Factory*。

产品形态：**3D 第一人称单文件网页游戏**。玩家在 **15×10×5 m** 巧克力工厂夜班仓库里，从 50 个板条箱堆掀板、取出巧克力箱、搬到 7.4 m 长桌倒箱，长按左键拆糖纸（**拆开 +1 FOIL**），把裸巧克力送进东墙**铁窗**（**再 +1 FOIL**），或用托盘一次倾倒；用 FOIL 买魔法自动线，最后**右键拿起桌上的 Foil Detector**实时定位金奖券（或清完 50 箱找最后一箱），拿到音乐会邀请函。

> 当前状态：**v0.7.8 完成（木条板墙 + 钢构 H 架长桌 + 同源手机触屏分支），代码/静态门禁全绿；已保存检查点 tag `v0.7.8-checkpoint`（非 release/acceptance tag）；Chrome/Edge 运行验收、手机真机验收 HELD**。真人 5 局、教室 fps、M4、M1/M2 手工修改未做。**不是最终验收。**
> **平衡（下界模拟，非真人）**：1000×3 seeds band PASS — normal p50 **4:25**/p95 4:26、slow p95 **5:52**、fast p50 **3:32**、100% 完成、全清 3.06–3.10 h。未改冻结成本/前置，**不声称真人 band 达标**。
> **v0.7.8 变更**：墙面统一为竖向企口木板 + 明露木柱/顶圈梁/踢脚线（去砖纹）；7.4 m 长桌改为钢结构 3 组 H 架/6 腿 + 围裙/上下横撑/斜撑/底脚（桌面/topY/碰撞/槽位/托盘不变）；新增同源手机版 `game/the-golden-wrapper-mobile.html`（左下摇杆 + 右侧滑动 + WORK/USE 点按/长按 + 暂停/全屏/横屏，禁键鼠）。桌面键鼠体验与游戏内无按钮不变。
> **2026-12-05 验收后修复**：墙贴图设 `RepeatWrapping`（修复第一轮截图中木板只出现一段、其余空白的问题）；手机底部控件 `100dvh`/边距、`touch.js` document 级坐标兜底、触摸后 900 ms 内 blur 不误暂停；新增手机版标题页 `DEBUG LOG` / `?debug=1` 页面内日志（Safari 无 console 时用）；两个 build 重新冻结，仍为 HELD。
> **v0.7.7 变更（历史）**：自动线阶段 2 倒箱→堆上拆糖；金券手动拆出→面前查看→金光→结算。
> **根因修复（v0.7.6 历史）**：自定义 quad winding 曾反向，已修 418 个三角形并由 `scene_probe` 永久断言。

| 项目 | 内容 |
|---|---|
| 课程 | EAP AI Foundations |
| 作业 | Winter Concert AI Project |
| 形式 | Individual |
| 演出信息 | 11 December · Grand Theater, our school · Winter Concert · Charlie and the Chocolate Factory · Tickets: ask the concert committee |
| 当前阶段 | v0.7.8 代码/静态完成、浏览器/真机验收 HELD；见 [docs/22](docs/22-v0.7.8-contract.md) |
| 当前 build | 桌面 `game/the-golden-wrapper.html` **1,554,809 B / 27,527 lines / sha256 `a021150b…`**；手机 `game/the-golden-wrapper-mobile.html` **1,583,111 B / 28,352 lines / sha256 `41861796…`**（各自预算 5,000,000 B） |

## 文档（当前状态）

| 文档 | 读它来回答 |
|---|---|
| [docs/22-v0.7.8-contract.md](docs/22-v0.7.8-contract.md) | **当前合同 + 实现结果**：木条板墙/钢构长桌/手机触屏分支；门禁/平衡/预算 |
| [docs/20-v0.7.7-contract.md](docs/20-v0.7.7-contract.md) | **v0.7.7 合同 + 结果**（历史）：自动线倒箱→堆上拆糖 / 金券面前查看→自动结算 |
| [docs/19-v0.7.6-contract.md](docs/19-v0.7.6-contract.md) | **v0.7.6 合同 + 结果**（历史）：真实 2×2×2/开箱框架/托盘 72/自动进托盘/手持探测器/金券/winding 根因 |
| [docs/16-v0.7.4-contract.md](docs/16-v0.7.4-contract.md) | **v0.7.4 规则合同 + 结果**（v0.7.6/7/8 保留其规则/存档/布局业务约束） |
| [docs/03-gdd.md](docs/03-gdd.md) | **游戏怎么做**：世界、操作、流程、科技树、挑战、存档、技术方案（v0.7.8） |
| [docs/02-standards.md](docs/02-standards.md) | 代码/交互/文案/素材/Prompt/Git/测试规范（含手机版） |
| [docs/06-v0.7-revision-backlog.md](docs/06-v0.7-revision-backlog.md) | v0.7.8 需求原话、当前决策、落点、待办 |
| [docs/04-prompt-log.md](docs/04-prompt-log.md) | 真实 Prompt 记录（M1–M3 + v0.7.1–v0.7.7；M1/M2 手工修改待用户） |
| [docs/13-history.md](docs/13-history.md) | **历史归档**：v0.1–v0.7.8、旧验收/检查点/历史浏览器记录 |
| [docs/18-next-conversation-prompt-v0.7.6.md](docs/18-next-conversation-prompt-v0.7.6.md) | v0.7.6 任务提示词（原文；已执行） |
| [docs/01-project.md](docs/01-project.md) | 交付、范围、里程碑、风险、待确认 |
| docs/09 / 10 / 12 / 14 / 15 / 17 / 19 / 20 / 21 | 历史合同/提示词（业务规则以 docs/16 为准，当前以 docs/22 为准） |

## 课程要求交付 4 项

1. **最终产品**：桌面 `game/the-golden-wrapper.html` + 手机 `game/the-golden-wrapper-mobile.html` — 各自单文件、离线可玩；v0.7.8 下界模拟正常一局 ≈4:25–5:52（**不是真人 5 局数据**）
2. **Prompt log**：≥8 条，含 ≥3 次迭代改进
3. **Design rationale**：300–400 词英文，**本人撰写**（AI 只做结构与语病检查）
4. **Presentation**：3–5 分钟英文演讲 + 现场演示

## 操作（v0.7.8）

### 桌面（键鼠，不变）

| 输入 | 作用 |
|---|---|
| 鼠标移动 | 只转视角；上下 ±80°；锁定后不受屏幕边缘限制；不做光标模拟/夹取 |
| W A S D | 行走；房间/桌/箱堆碰撞；不能跳 |
| **左键** | 掀板、买科技、**金券查看期间提前点击可立即结算**、吃裸巧克力；**手上有带纸巧克力时：瞄桌箱→倒箱优先；其他→长按 700 ms 拆整叠**；桌面关闭箱倒箱也是长按 700 ms + 1.4 s |
| **右键** | 巧克力拿起/放下（整叠）、箱内拿箱、桌面放箱、**关闭桌箱拿回手上**、裸巧克力送东墙铁窗、**按住托盘 → 拿在手上 → 松开在铁窗或桌面**、**空手右键拿起探测器 → 再右键任意位置放回** |
| 科技板 | 准星瞄节点 + 左键买；世界内无按钮 |
| 探测器 | 桌上是固定黄铜道具；空手右键拿起，相机右下完整表盘+指针实时指向金券容器，HUD 常显 `DETECTOR · 箭头 · NEAR/FAR`；手持时右键其它目标先收起；暂停/失焦/CONTINUE 自动回桌面；不占手容量、不写存档 |

### 手机（触屏，`game/the-golden-wrapper-mobile.html`）

| 操作 | 作用 |
|---|---|
| 左下摇杆 | 移动（死区 0.15、松手回中）；不点地移动/不自动寻路 |
| 右侧滑动 | 看视角（x≥40% 视口；无 pointer-lock） |
| **WORK / USE 点按** | 主按钮 WORK/USE：掀板、买科技、吃糖、金券查看期间提前结算 |
| **WORK / USE 按住** | 倒箱 700 ms + 1.4 s、拆整叠 700 ms；松手取消；进度环在按钮上 |
| **PICK UP / PUT DOWN 点按** | 拿/放箱、裸糖、探测器拿起/收起、桌面动作 |
| **PICK UP / PUT DOWN 按住 + 另一拇指滑动** | 托盘搬运；松手在准星目标（铁窗/桌面）放下；暂停/失焦/旋转恢复托盘 |
| PAUSE / 全屏 / 灵敏度 | 右上 PAUSE；标题/暂停页 FULLSCREEN（失败静默）；暂停页有 LOOK SENSITIVITY 滑杆（0.0012–0.008 rad/px，默认 0.0036，存独立设置 key）；只支持横屏，竖屏提示旋转并暂停 |

- 桌面 7.4 m；**东墙回收目标是铁窗本体**（无短传送带）；托盘右键拿起后可在铁窗释放倾倒，或放回桌面。
- 科技树 **11 节点**；C2 最低 **156** FOIL（3 个自动节点）；**基础 2 FOIL/块**；save v6（21 字段，未升版本）；手机/桌面共用同一存档 key。
- **桌面游戏内没有任何操作按钮**：科技升级通过墙上的实体科技板完成；准星只有单点 + 临时读条圆环。手机版仅允许屏幕触控控件。
- **v0.7.8 建模**：四面墙为连续竖向木板（无砖纹）+ 明露木柱/顶圈梁/踢脚线；桌下为 3 组钢 H 架/6 腿 + 长围裙 + 上下横撑 + 12 斜撑 + 底脚；桌面尺寸/topY/碰撞/槽位/托盘不变。
- **v0.7.7**：自动线阶段 2 先把箱**倒成真实巧克力堆**（手动倒箱动画），再从**堆上拿糖拆开**；金券手动拆出后**放到相机面前查看**约 1.5 s，**金光一闪进入结算**。
- v0.7.6 保留：板条箱 **1.20×0.82×0.50**、内部 **2×2×2 / 8 全尺寸箱**、完整开箱框架、托盘 **72**、裸糖自动进托盘、金券明亮金色。v0.7.5 保留：铁窗直选/托举手提/开顶巧克力箱/魔法光点载体无魔法手。

## 快速开始

```text
game/the-golden-wrapper.html          # 桌面：双击用 Edge / Chrome 打开（file:// 可用，无需联网）
game/the-golden-wrapper-mobile.html   # 手机：用手机浏览器打开（同源内容，触屏操作）
```

开发时编辑 `src/`，运行 `python tools/build_game.py`（桌面）与 `python tools/build_game.py --mobile`（手机）重新生成两个运行文件。直接双击打开的是 `game/` 下的构建产物，不是源码。

## 目录结构（当前）

```text
EAP Project/
├─ README.md
├─ docs/
│  ├─ 01-project.md / 02-standards.md / 03-gdd.md / 04-prompt-log.md
│  ├─ 06-v0.7-revision-backlog.md / 13-history.md
│  ├─ 16-v0.7.4-contract.md（规则合同）
│  └─ 22-v0.7.8-contract.md（当前合同+结果）
├─ src/
│  ├─ shell.html / shell-mobile.html
│  ├─ copy.json / copy-mobile.json / tuning.json / tuning-mobile.json（v6）
│  ├─ core/ state/golden/automation/economy/challenges/save/select
│  ├─ world/ materials/scene/magic/pile/fx/board/interaction/drag/hud
│  ├─ input/input.js（桌面）/ input/touch.js（手机）
│  └─ boot.js
├─ tools/
│  ├─ vendor_three.py / build_game.py / check_copy.py
│  ├─ core_test.py / select_test.py / automation_test.py / interaction_test.py
│  ├─ balance_sim.py / scene_probe.py
│  ├─ mobile_input_test.js / mobile_test.py
│  ├─ soft_render.py + soft_render_worker.js（无浏览器软件审查渲染）
│  ├─ e2e_test.py（M1–M3 历史）/ e2e_v07.py（v0.7 静态+浏览器验收；浏览器 HELD）
├─ game/the-golden-wrapper.html          # 桌面运行时文件
├─ game/the-golden-wrapper-mobile.html   # 手机运行时文件
└─ .tmp/                                 # 临时构建/测试证据（gitignore）
```

## 测试（v0.7.8 真实结果）

```text
python tools/build_game.py
python tools/build_game.py --mobile
python tools/check_copy.py
python tools/check_copy.py --mobile
python tools/core_test.py
python tools/select_test.py
python tools/automation_test.py
python tools/interaction_test.py
python tools/scene_probe.py
python tools/mobile_test.py
python tools/soft_render.py --all
python tools/e2e_v07.py --static-only
python tools/balance_sim.py --runs 1000
```

| 门禁 | 结果（2026-11-30） |
|---|---|
| build | 桌面 **1,554,809 B / 27,527 lines / sha256 `a021150bc02b1067ca484e59509893006913116dffdf5e982619b733f67d5833`**；手机 **1,583,111 B / 28,352 lines / sha256 `4186179658a9d7377c5670f528c72b14f0aeb1b6bd1fec2f76f87d9acc89b0ac`**；各自 1 inline script、0 external、≤5,000,000 B |
| check_copy | 桌面/手机 **OK**：11 节点 / 50×8×60 / save v6 / 2 FOIL / C1 15 / C2 156 / 7.4 m / 铁窗目标 / crate 2×2×2 / tray 72 / 手持探测器；手机无键鼠/pointer-lock API |
| core_test | **685 pass / 0 fail / 0 skip**（28 groups；规则未改） |
| select_test | **163 pass / 0 fail**（9 groups） |
| automation_test | **369 pass / 0 fail**（13 groups） |
| interaction_test | **335/335 checks，25/25 groups PASS** |
| scene_probe | **1037/1037 checks，28/28 groups PASS**（+room_modeling 97 / table_base 103；原 837 不削弱） |
| e2e_v07 --static-only | 桌面 **54 pass / 0 fail / 0 skip** + 手机 **21 pass / 0 fail / 0 skip**（双产物、墙板/桌面、手机隔离/无键鼠） |
| mobile_test + Node harness | **PASS 8/8**；`MOBILE TEST PASS 400/400`（摇杆/滑动/WORK/USE/多点/暂停/全屏/无键鼠监听） |
| balance_sim 1000×3 | **band PASS（下界模型）**：normal 4:25/4:26；slow 5:52；fast 3:32；100% 完成；全清 3.06–3.10 h。**不是真人 5 局证据** |
| 浏览器运行（Chrome/Edge） | **未跑 / HELD**：新墙/桌建模、1280×720、console、断网、FPS、C1–C3 由用户手动验证 |
| 手机真机 | **未跑 / HELD**：横屏/旋转、摇杆/滑动、WORK/USE、托盘搬运、暂停/全屏、安全区、fps、console、断网由用户手动验证 |

`tools/soft_render.py` 是无浏览器软件审查渲染（real three.js + Canvas stub + 纯 JS 光栅器），只用于结构审查，不是浏览器/真机验收；它不做背面剔除，不能证明 winding（由 scene_probe 叉积断言证明）。用户已确认其颜色/纹理观感与真实游戏不一致，**不得当作视觉验收**。

**不声称**：真人 5 局、教室 fps、M4、M1/M2 手工修改、Chrome/Edge 运行验收、手机真机验收；浏览器无关 probe/static 通过不等于最终验收。

## 技术说明

- **3D 是硬性交付内容**：无 2D 降级；遇性能问题靠像素比/粒子/雾分级降载，不裁场景与玩法。
- **three.js r158**（MIT）构建时由 `tools/vendor_three.py` 校验并内联；运行时零网络。实测 three.min.js 651,651 B / SHA-256 `3b3a1c97…`。
- **单文件预算 5,000,000 B**（用户 2026-11-01 批准；不压缩/不 gzip）；当前 v0.7.8 桌面 1,554,809 B、手机 1,583,111 B。构建时只删除整行源码注释，源码保留完整注释。
- **不使用物理引擎**：碰撞是矩形边界夹取 + AABB 推出；倒箱/糖纸/托盘/开箱板件/魔法自动线全部脚本化 tween。
- 无图片/音频/字体文件：几何体 + Canvas 程序纹理；系统字体；主窗外为远层 Canvas + 低多边形 3D 场景 + 雾/雪/视差；东墙窗口为**铁窗框/窗扇 + 黑渐变蒙版**，无短传送带、无墙外模型。
- 渲染预算：mesh ≤130、draw ≤120、三角面 <60k、可见巧克力 ≤**870**；无 24,000 mesh。v0.7.8 场景约 58,230 tris（墙面木构 +1 draw call/+324 tris；桌面底座同 mesh/+324 tris）。
- **v0.7.8 建模**：`wallPlanks` 512×512 竖向木板纹理（10 板/2 m tile=0.20 m），`roomTimber` 1 个 InstancedMesh（27 实例 = 17 柱/4 梁/6 踢脚，woodDark）；`tableSteel` 1 个 InstancedMesh（38 实例，steel，含 6 腿/2 围裙/3 上横梁/3 低位横撑/2 长下撑/12 斜撑/6 底脚/4 包边）。无新 collider/light/interactable。
- **手机版**：同源 core/world/boot；`input/input.js` 不打包，`input/touch.js` 仅 pointerType==="touch"，无键盘/鼠标/pointer-lock；`shell-mobile.html` + `copy-mobile.json` + `tuning-mobile.json` 深合并；桌面 copy/tuning/build 不受影响。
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
- [x] v0.7.1 / v0.7.3 / v0.7.5 / v0.7.6 / v0.7.7 / v0.7.8 检查点（`v0.7.8-checkpoint` 为本轮阶段检查点）
- [x] v0.7.4 规则/自动线/save v6/探测器；build 1,396,815 B / `d48e52b9…`
- [x] v0.7.5 视觉/交互相位；build 1,446,840 B / `13f538cc…`
- [x] v0.7.6 真实 2×2×2、开箱完整框架、winding 根因、托盘 72、裸糖自动进托盘、手持探测器、明亮金券；build 1,502,397 B / `2f32f94c…`
- [x] v0.7.7 自动线倒箱→堆上拆糖、金券面前查看→金光→结算；build 1,533,285 B / `373fd085…`
- [x] v0.7.8 木条板墙 + 钢构 H 架长桌 + 同源手机触屏分支；桌面 1,554,809 B / `a021150b…`、手机 1,583,111 B / `41861796…`；浏览器无关门禁全绿；已保存检查点 tag
- [ ] Chrome/Edge 运行验收（HELD；用户手动或授权后进行；含新墙/桌建模）
- [ ] 手机真机验收（HELD；用户手动打开手机 build；Node harness 不是真机证据）
- [ ] 真人 5 局、教室 fps、M4、M1/M2 手工修改（未做，不声称）
- [ ] 真实玩家数据确认 4–6 分钟 band（下界 4:25，非真人证明）
- [ ] Design rationale（本人撰写）、演讲排练
- [ ] 通过运行验收后再决定 release tag（checkpoint tag 不是最终验收）
