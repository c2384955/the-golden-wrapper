# 下一对话开始提示词 — v0.7.8 场景建模统一（木条板墙 / 钢构长桌）+ 手机版分支（触屏操控）

版本 v0.7.8-prompt · 2026-11-30 · 状态：**待用户新对话执行**（v0.7.7 检查点已保存；本轮只讨论/写提示词，不实现）

> 用法：新对话 → 计划模式 → 把下面「提示词正文」整段复制发送。
> 当前检查点：tag **`v0.7.7-checkpoint`**（commit `957fdc3`；浏览器验收 HELD；不是 release/acceptance tag）。
> 当前 build：`game/the-golden-wrapper.html` **1,533,285 B / sha256 `373fd0851b1592f66e968bece048e291fc39347288c2cee14d0dfe32d75c8b21`**（26,833 lines，1 inline script，0 external）。
> 浏览器安全红线：不新建 profile、不用 `--user-data-dir` 反复启动、不触发 Windows 登录/密码/自动登录；默认不启动浏览器，只允许用户手动打开或明确授权一个既有/持久 profile。手机真机验收由用户手动完成。

---

## 提示词正文（从这里开始复制）

# 任务：EAP AI Foundations《The Golden Wrapper》v0.7.8 — 场景建模统一 + 手机版分支（触屏操控）

你是这个项目的 Lead 工程师。工作目录：`C:\Users\Chace IV\OneDrive\桌面\EAP Project`（Windows，OneDrive）。仓库 `main` 分支。**token、工具调用、时间均无限制**；请做详细调试、逐项对齐需求、真实验证，不要为了省时间走捷径或凭猜测改代码。

当前检查点：tag **`v0.7.7-checkpoint`**（commit `957fdc3`），build `game/the-golden-wrapper.html` **1,533,285 B / sha256 `373fd0851b1592f66e968bece048e291fc39347288c2cee14d0dfe32d75c8b21`**（26,833 lines / 1 inline script / 0 external；预算 5,000,000 B，不压缩/不 gzip）。旧 tag 保留：`v0.4-vertical-slice` → `v0.5-tech-tree` → `v0.6-inspection` → `v0.7.1-checkpoint` → `v0.7.3-checkpoint` → `v0.7.5-checkpoint` → `v0.7.6-checkpoint` → `v0.7.7-checkpoint`。M1–M3 历史验收保留；M4 暂停/未完成；真人 5 局、教室 fps、M1/M2 手工修改仍未做（不得代填/声称）。**v0.7.8 完成后保存阶段性检查点；不宣布最终完成、不打 release tag。**

> 验收状态说明（务必如实）：v0.7.7 的浏览器/视觉验收仍按 **HELD** 记录。用户曾在 2026-11-01 用浏览器实际运行并留下截图（`submission/_internal/images/` 4 张，含结算画面；课程提交包 `submission/` 为未跟踪文件），但正式冒烟清单仍缺“浏览器/版本、console error、断网可玩”等证据，因此不得据此写“浏览器验收通过”。手机版真机验收同样 HELD。若用户在本轮明确确认冒烟通过，再更新 docs/02 §11.2 的记录与检查点措辞。

## 0. 先只读探索并计划，不要直接改代码

1. 先读：`docs/20-v0.7.7-contract.md`（上一轮实现/测试结果）、`docs/16-v0.7.4-contract.md`（规则/存档/经济合同）、`docs/03-gdd.md`、`docs/02-standards.md`、`docs/06-v0.7-revision-backlog.md`、`docs/13-history.md`、`docs/21`（本文件）；当前 `src/`、`tools/` 全部门禁。
2. 复现并确认下面 §3 的建模问题与 §4 的手机端改造点在当前 build 的具体位置（桌面/墙/触控输入/构建管线）；先不改 `src/`、`game/`、`docs/`。
3. 给出可执行计划：墙面/桌子几何与材质、draw call/三角面/预算、手机版文件/输入层/构建分支、触控映射/手势/UI 布局、桌面回归、测试与真机验收、写作用域、工期。
4. 用户批准后再建/更新 `docs/22-v0.7.8-contract.md`，分配 Agent Teams；不要把计划阶段的猜测写进代码或文档结果。
5. 先运行现有门禁作为基线：`check_copy`、`core_test`、`select_test`、`automation_test`、`interaction_test`、`scene_probe`、`e2e_v07 --static-only`、`balance_sim.py --runs 1000`；记录真实数字。

## 1. 不可变约束

- **桌面版**：单文件 HTML；three.js r158 构建时内联；运行时零网络；3D 第一人称硬性；无 2D/物理引擎/跳跃/重力/实时阴影/后处理/PBR/外部素材/CDN；**游戏内无操作按钮**（科技板是实体板）；英式拼写；F1–F5 + credits 一字不差。
- **手机版**：另出一个分支文件 `game/the-golden-wrapper-mobile.html`；与桌面版**同源构建、内容相同**（同一 core/world 场景/规则/存档/挑战）；**禁用键盘鼠标输入**，只用触屏（按钮/滑动/点按/长按）；手机版允许屏幕上的触控控件（不是游戏菜单按钮）；桌面版保持无按钮、键鼠体验不变。
- **不改变**：save v6 / 21 顶层字段 / 2 FOIL 经济 / 11 节点 / C1 15 / C2 156 / Sugar 120s / 三挑战 / 24,000 守恒 / 金券与探测器规则 / 自动线规则 / 房间尺寸 15×10×5 / 桌面 7.4×1.6、topY 0.95、桌位/托盘/科技板/窗/箱堆位置与碰撞 / 东墙铁窗 portal 1.2×0.95 / 北窗 4.4×2.8。建模改动是表现层，不改任何玩法/碰撞尺寸。
- 不新建浏览器 profile/`--user-data-dir`/不触发 Windows 登录；默认不启动 Chrome/Edge。桌面视觉验收、手机真机验收均 **HELD**；`tools/soft_render.py` 只作审查证据，不是浏览器/真机验收。
- **体积**：桌面 build 与手机 build **各自** ≤ **5,000,000 B**（不压缩/不 gzip）。当前桌面 1,533,285 B；手机版预计 ±30 KB 以内；超 5 MB 先裁重复/旧兼容，仍超则停下给用户精确超量与选项，不得擅自 gzip/压缩/改预算。
- 写作用域不重叠；Lead 负责构建、集成、测试、git、文档、prompt log；组员不 commit、不写 `game/`/`docs/`。
- **提交材料**：`submission/`、`The_Golden_Wrapper_Submission.zip`、`tools/make_*` 目前是**未跟踪**文件（用户 2026-11-30 决定不纳入 git 检查点）；不要删除/覆盖它们；如用户之后要求刷新提交包，再单独处理。

## 2. 用户本轮 2 点需求（原文，2026-11-30）

1. 建模优化，特别关注桌子和墙面的建模。桌子下方的支撑结构不合理，墙面部分有像砖块的方块结构，但大部分部分都是木屋质感的条状堆叠，统一成更合理的建模。
2. 另作手机端适配，分支一个手机版文件，其它内容相同，但禁用键盘鼠标输入，改为用按钮，滑动，点按长按的操作方式。

讨论的主要是细化操作方式、建模问题（已由用户拍板，见 §4/§5）。

## 3. 当前实现基线（先读代码确认，不要只信本段）

### 3.1 桌子（7.4 m 长桌，`src/world/scene.js` `buildTable()` 约 825 行）

- 桌面：`addBox(scene, TABLE.length, 0.12, TABLE.width, woodTable, 0.4, 0.89, 0.6)`；`topY=0.95`；碰撞为 7.4×1.6 的桌面 AABB（`TABLE_RECT`），玩家不能走到桌下。
- 支撑：一个 `InstancedMesh(steel, 11)`：
  - 两条长钢包边（z=±(0.8-0.02)，y=0.915，7.4×0.065×0.05）；
  - **4 条钢腿**（0.1×0.9×0.1，x=0.4±3.25，z=0.6±0.56）+ 4 个底脚板（0.17×0.03×0.17）；
  - **1 根低位长撑**（y=0.31，长 6.5，0.06×0.06，z=0.6）。
- 用户观感：“7.4 m 长桌只有 4 条细腿 + 一根低位长撑，支撑结构不合理”。真实浏览器截图（`submission/_internal/images/shot_shift.png`，用户 11-01 截图）可见：桌子像长凳、腿部过细、缺少围裙/横撑/斜撑/中间支撑。

### 3.2 墙面（`src/world/scene.js` `buildRoomShell()` 约 675 行）

- 四面墙都是**平面**，共用 `wallMaterial()`（约 653 行）采样同一张 **`brick`** 纹理（`materials.js` `brick()` 约 291 行）：**上部 74% 画砖块、下部 26% 深色木护墙板 + 腰线**，按墙段做连续 UV（窗/门洞处对齐）。
- `MAT` 注册：`wall: () => lambert({ map: repeated("brick",4,1) })`、`wallSide: ...`（`materials.js` 约 1205 行）。材质名/纹理名 `brick` 被墙使用。
- 其它房间构件：5 根木吊顶龙骨（0.18×0.22，y=4.88，woodDark）+ 木吊顶；8 根铆接钢柱（0.2×4.8×0.2，steelDark，四角 + 墙中点）；混凝土地面；北墙主窗木框/窗台/雪；东墙铁窗 / 黑色遮罩；科技板 (1.6,2.6,4.995)；告示板 (6.4,1.9,-4.995)。
- 用户观感：“部分墙像砖块方块，但大部分是木屋质感的条状堆叠”（砖纹 74% + 木护墙板/木吊顶/木箱/木桌混在一起），要求统一成更合理的建模。

### 3.3 桌面/手机输入的现状

- `src/input/input.js`（约 841 行）是**唯一**注册键盘/鼠标/pointerlock 的模块：`mousemove/mousedown/mouseup/contextmenu/keydown/keyup/pointerlockchange/pointerlockerror`；`requestPointerLock`；`consumeLook/consumeMove` 由键鼠状态产生。
- 其它模块只通过 `GW.input.*` 读取输入（已枚举）：`canControl/consumeLook/consumeMove/consumeSecondaryInterrupt/debugLog/enterGame/getActionClickCount/getDiag/getHintShown/getLastActionAt/getLockState/getTargetId/init/isDown/isFallback/isLocked/isPending/isPlaying/isPrimaryHeld/isRawMode/isSecondaryHeld/leaveGame/onPrimaryCancel/onPrimaryUp/update/wasSecondaryInterrupted`。
- `src/boot.js` 注册 `GW.input.init({canvas,onPrimary,onPrimaryUp,onPrimaryCancel,onSecondaryDown,onSecondaryUp,onHint,onPointerLockLost})`；暂停由 pointer-lock 丢失/可见性变化触发；`#pause-screen` 点击恢复；标题/结局覆盖层是 DOM 按钮；无游戏内按钮。
- `src/shell.html`：`#game-canvas`、`#hud`、标题/暂停/结局覆盖层、`#title-controls` 文案（WASD/Mouse/Left/Right）、`/*__INLINE_SCRIPT__*/`。
- `tools/build_game.py`：`GAME_FILES` 固定列表（含 `input/input.js`），单 `shell.html`，输出 `game/the-golden-wrapper.html`，`.tmp/build-meta.json`；`--out` 可换路径；`check_final` 预算 5 MB、1 script/0 external。
- `tools/check_copy.py` / `tools/e2e_v07.py --static-only` 目前只校验桌面 build（build meta、facts、markers、copy、预算）。
- 现有桌面门禁（v0.7.7 最终）：core 685/0、select 163/0、automation 369/0、interaction 335/335、scene_probe 837/837、e2e static 51/0/0、check_copy OK、balance 1000×3 PASS（normal 4:25.2 / fast 3:32.0、100%、全清 3.06–3.10 h，下界非真人）。

## 4. 讨论结论（用户 2026-11-30 已拍板，作为本轮冻结输入）

### 4.1 手机端操控（全部按推荐项）

- **移动 + 视角**：左侧**虚拟摇杆**移动；右侧**屏幕滑动**看视角；右下 **WORK / USE 两个大按钮**；横屏游戏；竖屏显示“请旋转手机”并暂停；标题页/暂停页提供**全屏按钮**（Fullscreen API，失败静默降级）。
- **长按/搬运**：保留桌面语义，不改规则层——
  - **按住 WORK** = 左键长按（倒箱 700 ms + 1.4 s、拆整叠 700 ms；松手取消/未完成）；
  - **点按 WORK** = 左键短按（掀板、买科技、吃裸巧克力、金券查看期间提前结算、瞄准提示动作）；
  - **点按 USE** = 右键短按（拿/放箱、拿回桌箱、拿/放裸糖、探测器拿起/收起、科技板/桌面动作）；
  - **按住 USE + 另一只拇指滑动看** = 右键按住（托盘搬起后瞄准铁窗/桌面，松手放下）；探测器点按拿起/再点按收起；
  - **暂停按钮** = Esc/pointer-lock 丢失的替代；点按暂停覆盖层恢复。
- 不做“点地移动/自动寻路”、不做托盘点按切换式（后续如有需要再评估）。

### 4.2 建模方向

- **墙面：全木条板墙**（竖向企口木板通高 + 明露木柱/横梁 + 踢脚线；**去掉砖纹**；钢柱/铁窗/窗框/科技板/告示板保留）。与木箱、木桌面、木吊顶统一成“木构仓库 + 钢构节点”。
- **桌子：钢结构 H 架 / 6 腿**（3 组 H 架/6 条钢腿 + 长围裙 + 两道下撑 + 斜撑 + 底脚板），与钢柱/钢包边一致；桌面尺寸/topY/碰撞不变。

### 4.3 检查点范围

- 用户选择“只提交代码/文档”：本轮结束提交 `src/`、`tools/`、`docs/`、`README`、`game/` 两个 build；**不**提交 `submission/`、zip、`tools/make_*`（保持未跟踪）。

## 5. 建议实现方向（计划阶段再定，不要直接照抄）

### 5.1 墙面统一为木条板墙

- **纹理**：新增/替换为 `wallPlanks`（竖向企口板，暖中棕；板宽视觉约 0.15–0.20 m；细木纹/节疤/板缝；无砖块）。`materials.js` 的 `brick()` 改为木条板绘制（或新增 `wallPlanks()` 并让 `wall`/`wallSide` 指向它；删除不再使用的 brick 纹理名/注册，避免死代码）。
- **UV**：沿用 `wallMaterial()` 的连续 UV（窗/门洞处对齐）；校准 `repeated`/`uTotal`，使板宽在 15 m 墙上视觉合理；四面墙一致。
- **结构建模**（新增 3D 层次，不只贴图）：
  - **踢脚线**：沿四面墙 0.14 m 高 × 0.03 m 深的深木条；遇门/东墙 portal 断开；
  - **明露木柱**：0.16×0.16 断面，通高（约 4.9 m），沿墙每 ~2.5–3.0 m 一根，避开主窗 (-6.4..-2.0, y1.6..4.4)、东墙 portal (z0..1.2, y0.975..1.925)、南墙门 prop；四角与现有 8 根钢柱错开或并置（钢柱保留）；
  - **顶圈梁/墙板压条**：y≈4.80 沿墙 0.16×0.16 的深木横梁，与吊顶龙骨衔接；
  - 可选**腰线**：y≈2.4–2.6 的细木条（若与窗台/科技板冲突则省略）；
  - 全部用 InstancedMesh（柱/梁/踢脚各 1 个或合并为 1–2 个 draw call），共用 `woodDark`/新增深木材质，**不加新光源**；不改变墙碰撞/玩家活动范围；柱子贴墙厚度 ≤0.1 m，避免玩家贴近时穿模（必要时微调房间 clamp 或柱深，但不得改房间尺寸）。
- **保留**：北窗 4.4×2.8 @(-4.2,3.0)、东墙铁窗 portal 1.2×0.95 @(y1.45,z0.6)、黑遮罩、科技板、告示板、木窗框/窗台/雪、吊顶木龙骨、8 钢柱、混凝土地面；不得改动任何碰撞/交互目标。
- **QA**：`scene_probe` 新增/更新 `room_modeling` 组：墙纹理名/UV/无 brick；木柱/梁/踢脚数量与位置；所有新增 box 的面法线/材质 FrontSide；新增实例不进入 raycast 交互；draw call/三角面预算；`soft_render` 新增 `wall-corner`/`table-under` 审查 pose（仅证据）。

### 5.2 桌子钢构 H 架 / 6 腿

- **桌面**：保留 7.4×0.12×1.6 @topY 0.95、woodTable 材质、两条长钢包边、接触阴影、`TABLE_RECT` 碰撞；可加两条端部钢包边。
- **底座**（全部钢材质，尽量合并进现有 1 个 InstancedMesh，cap ~40）：
  - **6 条钢腿**：3 组 H 架 @ x = 0.4 + {-3.2, 0, +3.2}，z = 0.6 ± 0.55；断面 0.12×0.9×0.12；每组底部 2 个底脚板 0.18×0.03×0.18；
  - **长围裙**：2 条沿 x 的 0.10×0.16×~7.0 钢梁，位于桌面下 z=±0.55、y≈0.82；
  - **H 架横梁**：3 条沿 z 的 0.10×0.14×1.3 梁，连接每组两腿，y≈0.82；
  - **低位横撑**：3 条 0.08×0.10×1.2，y≈0.25；
  - **斜撑**：每组 H 架 2–4 根 0.05×0.05 斜钢条（两端在腿与横梁/下撑之间，旋转 box 实例），共约 12 根；
  - 可选端部封板/螺栓头细节（小圆柱/低模，控制三角面）。
- **约束**：所有底座几何在桌面 footprint（x -3.3..4.1，z -0.2..1.4）以内；不新增 walk collider；不改变桌面拾取/交互（桌面仍是唯一 `userData.type="table"` 拾取体；底座不进入 interactables/raycast 交互）；不改变 5 个 box slot、托盘、pile；不新增光源。
- **QA**：`scene_probe` 新增 `table_base` 组：6 腿位置/尺寸、2 围裙、3 横梁、3 下撑、≥8 斜撑、底脚；所有实例在 footprint 内；材质 steel；桌面/碰撞/槽位/托盘/技术板不变；winding/法线检查；draw call 不增加（1 instanced mesh）。

### 5.3 手机版分支（新文件 + 触控输入层）

- **产物**：`game/the-golden-wrapper-mobile.html`（与桌面版同源；桌面 `game/the-golden-wrapper.html` 保持原样）。
- **构建**：`python tools/build_game.py --mobile` → 手机文件；桌面命令不变；两者都校验 1 inline script / 0 external / ≤5,000,000 B；`.tmp/build-meta-mobile.json` 单独记录；`check_copy.py --mobile`、`e2e_v07.py --static-only --mobile`（或同时检查两个产物）同步。
- **源文件**：
  - `src/shell-mobile.html`（新）：基于 `shell.html`，加 viewport meta（`width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover`）、手机 CSS（`touch-action:none`、安全区 `env(safe-area-inset-*)`、控件层、横屏/竖屏提示、全屏按钮、HUD 缩放、标题/结局在窄屏可滚动）；标题 controls 文案改为触屏说明；其余 HUD/事实/credits/覆盖层与桌面一致；
  - `src/input/touch.js`（新）：实现 §3.3 列出的全部 `GW.input` API（touch/pointer 事件；无键盘/鼠标/pointerlock 代码）；摇杆、滑动看、WORK/USE、暂停/全屏回调；
  - `src/copy-mobile.json`（新）：覆盖键鼠专用文案（如 `holdPour`→"HOLD WORK TO POUR"、`holdUnwrap`→"HOLD WORK TO UNWRAP"、`dragTray`→"HOLD USE TO CARRY"、`controls` 触屏版、`errors.*` 不显示）；构建时只在手机产物合并，桌面 copy 不变；
  - `src/tuning-mobile.json`（可选，新）：仅调 render 的像素比档位/触控灵敏度等表现参数；不改变玩法数值；
  - `src/boot.js`：加 `GW.MOBILE`/`window.GW_MOBILE` 分支——跳过 pointer-lock 提示/CLICK TO LOOK，接暂停按钮/全屏按钮/横竖屏，保持桌面行为完全不变；为手机暴露 `GW.app.pause/resume`（或由 touch.js 回调）；
  - `tools/build_game.py`：`--mobile` 变体（shell/GAME_FILES/输出/预算/元数据）；桌面路径不变。
- **操控细化（冻结为输入层语义，不改 interaction/core）**：
  | 操作 | 桌面 | 手机 |
  |---|---|---|
  | 移动 | WASD | 左下虚拟摇杆（模拟量、死区 0.15、松手回中） |
  | 看视角 | 鼠标 pointer lock | 画布上滑动（控件外；灵敏度可调；无 pointer lock） |
  | 左键 | 鼠标左键 | WORK 按钮：点按=短按；按住=长按（≤700 ms 由 interaction 判定） |
  | 右键 | 鼠标右键 | USE 按钮：点按=短按；按住=长按（托盘搬运） |
  | 倒箱/拆糖 | 按住左键 | 按住 WORK |
  | 托盘搬运 | 右键按住 + 鼠标看 | 按住 USE + 另一拇指滑动看，松手在准星目标放下 |
  | 探测器 | 右键拿起/再右键收起 | 点按 USE 拿起/再点按收起 |
  | 暂停 | Esc / 指针锁丢失 | 右上暂停按钮 → 暂停覆盖层，点按恢复 |
  | 全屏 | 无 | 标题页/暂停页全屏按钮（Fullscreen API） |
  | 横竖屏 | 无 | 只支持横屏；竖屏显示“请旋转手机”并暂停 |
- **触控 UI**：左下摇杆（底盘 ~112 px、摇杆头 ~48 px，半透明）；右下 WORK/USE 圆形大按钮（~72 px，带按下/长按进度环）；右上暂停（~40 px）；控件不遮挡准星/提示/关键 HUD；控件在标题/暂停/结局时隐藏；不新增游戏菜单按钮；英文文案（WORK/USE/PAUSE/FULLSCREEN/ROTATE YOUR PHONE 等）。
- **无键盘鼠标保证**：手机产物不包含 `src/input/input.js`；game JS 内不得出现 `requestPointerLock`/`pointerLockElement`/`addEventListener("keydown"/"keyup"/"mousedown"/"mousemove"/"mouseup"/"contextmenu")`；只用 pointer/touch 事件；静态检查 + Node 触控 harness 断言。
- **存档**：仍 save v6、key `golden-wrapper-save`、无新字段；手机/桌面同源行为；存储失败照旧降级。
- **性能**：手机初始 DPR 上限（如 min(devicePixelRatio,1.5)/档位），沿用现有 FPS governor；内容相同，不做 2D 降级/不裁场景；真机 fps HELD（由用户测试）。
- **暂停/失焦/可见性**：沿用现有行为；手机用暂停按钮进入暂停；`visibilitychange`/blur 暂停；恢复由暂停覆盖层点按；无 pointer-lock 相关提示。

### 5.4 测试 / 验收

- **桌面回归**：`node --check`、`py_compile`、check_copy、core_test、select_test、automation_test、interaction_test、scene_probe（含新建模组）、e2e_v07 --static-only、balance_sim 1000×3 全绿；桌面 build 仍 ≤5 MB、1 script/0 external、无游戏内按钮；桌面文件与 v0.7.7 行为等价（除建模表现外）。
- **手机专项**：`build_game.py --mobile` 成功；`check_copy.py --mobile`（facts/credits/触控标记/无键鼠字符串/预算/1 script/0 external）；`e2e_v07.py --static-only` 检查两个产物（build meta、mobile markers、touch 控件、无 keydown/mousedown 等）；新增 `tools/mobile_input_test.js` + `tools/mobile_test.py`（Node + DOM stub：摇杆→consumeMove、滑动→consumeLook、WORK/USE→onPrimary/onSecondary、长按计时、暂停/全屏回调、无键盘鼠标监听；可加载真实 `src/input/touch.js`，必要时加载真实 interaction 验证 hold 语义）；`soft_render` 新增 `wall-corner`/`table-under` pose 作审查证据（不是浏览器验收）。
- **浏览器/真机验收 HELD**：不启动/新建 profile、不连接真机自动化；用户手动打开桌面 build 与手机 build 验收（桌面：墙/桌新建模；手机：横屏、摇杆/滑动/WORK/USE/长按、托盘搬运、探测器、暂停/全屏、安全区、fps、console、断网）。不得把静态/软件渲染写成浏览器/真机 PASS。
- 完成后保存 **`v0.7.8-checkpoint`**（非 release/acceptance）；不宣布最终完成；人工项留白。

## 6. 写作用域 / 团队 / 依赖（建议）

| 角色 | 只写 | 任务 |
|---|---|---|
| Lead | `docs/**`、`README.md`、`src/boot.js`、`src/copy.json`、`src/shell.html`、`src/shell-mobile.html`、`src/copy-mobile.json`、`src/tuning-mobile.json`、`tools/build_game.py`、`tools/check_copy.py`、`tools/e2e_v07.py`、`tools/soft_render*.py/js`、`game/**`、git | 合同/文档、手机 shell/构建/boot 分支、copy、构建、集成、全门禁、检查点 |
| world-scene | `src/world/scene.js`、`src/world/materials.js` | 木条板墙纹理/木柱/梁/踢脚、钢构 H 架 6 腿长桌、QA facts（scene_probe 由 qa 改） |
| mobile-input | `src/input/touch.js` | 完整 `GW.input` 触控实现（摇杆/滑动/WORK/USE/暂停/全屏），无键鼠代码；Node 触控 harness |
| qa-dev | `tools/scene_probe.py`、`tools/interaction_test.py`、`tools/e2e_v07.py`、`tools/mobile_test.py`、`.tmp/qa/**` | 建模断言、手机静态/触控测试、双产物 static、门禁 |
| core-rules | 通常不改 | 本轮不改规则/经济/存档；若确需（不应发生）先问用户 |

依赖：Lead 冻结 docs/22 → world-scene（建模）+ mobile-input（触控层）并行 → Lead 手机 shell/构建/boot → qa 全量 → Lead 构建/门禁/文档/检查点。

## 7. 本轮不做 / 明确边界

- 不改玩法/经济/存档版本/成本/节点/挑战/房间尺寸/桌面碰撞/托盘/窗/箱堆；不改桌面键盘鼠标体验；不把手机控件加到桌面版。
- 不做点地移动/自动寻路；不做托盘点按切换式（除非后续用户要求）；不做竖屏适配（只做横屏 + 旋转提示）。
- 不新增光源/后处理/实时阴影/PBR/外部素材/音频/CDN/网络；不使用 2D 降级。
- 不启动浏览器/profile、不伪造浏览器/真机验收；不 tag release；人工项（真人 5 局、教室 fps、M4、M1/M2 手工修改）继续留白。
- 不删除/覆盖未跟踪的 `submission/`、zip、`tools/make_*`。

## 8. 建议先读/先跑的文件与命令

```text
docs/20-v0.7.7-contract.md
docs/16-v0.7.4-contract.md
docs/03-gdd.md
docs/02-standards.md
docs/06-v0.7-revision-backlog.md
docs/21-next-conversation-prompt-v0.7.8.md（本文件）
src/world/scene.js          # buildRoomShell / buildTable / 窗/门/柱/吊顶
src/world/materials.js      # brick（墙）、woodTable/woodDark/steel/ceiling/floor
src/world/interaction.js    # GW.input 使用、hold/右键语义
src/input/input.js          # 桌面输入 API（手机层要对齐）
src/boot.js                 # init callbacks / pause / overlays
src/shell.html              # HUD/覆盖层/__INLINE_SCRIPT__
src/tuning.json             # room/table/window/hatch/techBoard
tools/build_game.py         # GAME_FILES/单 shell/预算/元数据
tools/check_copy.py         # 桌面静态事实
tools/e2e_v07.py            # static-only
tools/scene_probe.py        # 场景 QA
tools/soft_render.py + worker
```

基线门禁（v0.7.7，先复跑确认）：check_copy OK；core 685/0；select 163/0；automation 369/0；interaction 335/335；scene_probe 837/837；e2e static 51/0/0；build 1,533,285 B / `373fd085…`；balance 下界 1000×3 PASS（normal 4:25.2、fast 3:32.0、100%、全清 3.06–3.10 h，非真人）。

---

（复制到上面「基线门禁」结束即可；下面不是提示词正文。）

## 附：v0.7.7 检查点保存信息

- tag：`v0.7.7-checkpoint`（commit `957fdc3`；非 release/acceptance tag）。
- build：`game/the-golden-wrapper.html` 1,533,285 B / 26,833 lines / sha256 `373fd0851b1592f66e968bece048e291fc39347288c2cee14d0dfe32d75c8b21`。
- 浏览器/视觉验收：HELD；v0.7.8 计划阶段未启动 Chrome/Edge、未新建 profile。
- 已知未做：真人 5 局、教室 fps、M4、M1/M2 手工修改。
- 未跟踪：`submission/`、`The_Golden_Wrapper_Submission.zip`、`tools/make_*`（用户 2026-11-30 决定不纳入本轮 git 检查点；不要删除/覆盖）。
- 下一轮需求：本文件 §2 的 2 点；实现前先只读探索、给计划并等用户批准。
