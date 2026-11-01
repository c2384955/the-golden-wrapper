# 下一对话开始提示词 — v0.7.6 板条箱 2×2×2 / 开箱建模动画 / 托盘扩容 / 手持探测器 / 金券建模

版本 v0.7.6-prompt · 2026-11-01 · 状态：**待用户新对话执行**（v0.7.5 检查点已保存；本轮不实现）

> 用法：新对话 → 计划模式 → 把下面「提示词正文」整段复制发送。
> 当前检查点：tag **`v0.7.5-checkpoint`**（本轮保存；浏览器验收 HELD；不是 release/acceptance tag）。
> 当前 build：`game/the-golden-wrapper.html` **1,446,840 B / sha256 `13f538cc12450968a3cdd1c13ef9cae05aaca2f9263aff29f471f5d982ef63f2`**。
> 浏览器安全红线：不新建 profile、不用 `--user-data-dir` 反复启动、不触发 Windows 登录/密码/自动登录；默认不启动浏览器，只允许用户手动打开或明确授权一个既有/持久 profile。

---

## 提示词正文（从这里开始复制）

# 任务：EAP AI Foundations《The Golden Wrapper》v0.7.6 — 板条箱真实 2×2×2、开箱建模/动画、托盘扩容、手持探测器、金券建模

你是这个项目的 Lead 工程师。工作目录：`C:\Users\Chace IV\OneDrive\桌面\EAP Project`（Windows，OneDrive）。仓库 `main` 分支。**token、工具调用、时间均无限制**；请做详细调试、逐项对齐需求、真实验证，不要为了省时间走捷径或凭猜测改代码。

当前检查点：tag **`v0.7.5-checkpoint`**，build `game/the-golden-wrapper.html` **1,446,840 B / sha256 `13f538cc12450968a3cdd1c13ef9cae05aaca2f9263aff29f471f5d982ef63f2`**；用户已把**项目单文件预算改为 5,000,000 B**（2026-11-01，v0.7.5 检查点后；不压缩/不 gzip）。旧 tag 保留：`v0.4-vertical-slice` → `v0.5-tech-tree` → `v0.6-inspection` → `v0.7.1-checkpoint` → `v0.7.3-checkpoint` → `v0.7.5-checkpoint`。M1–M3 历史验收保留；M4 暂停/未完成；真人 5 局、教室 fps、M1/M2 手工修改仍未做（不得代填/声称）。**v0.7.6 完成后保存阶段性检查点；不宣布最终完成、不打 release tag。**

## 0. 先只读探索并计划，不要直接改代码

1. 先读：`docs/17-v0.7.5-polish-contract.md`（上一轮视觉/交互相位结果）、`docs/16-v0.7.4-contract.md`（规则/存档/经济合同）、`docs/03-gdd.md`、`docs/02-standards.md`、`docs/06-v0.7-revision-backlog.md`、`docs/13-history.md`；当前 `src/`、`tools/` 全部门禁；`docs/18`（本文件）。
2. 复现并确认下面 §2 的 6 个问题在 v0.7.5 build 的具体位置；先不改 `src/`、`game/`、`docs/`。
3. 给出可执行计划：板条箱/箱子几何与碰撞尺寸、开箱动画/材质/背面策略、托盘 72 容量与视觉、手提探测器交互/输入/视觉、金券材质/光照、存档兼容、测试/平衡影响、写作用域、工期。
4. 用户批准后再建/更新 `docs/19-v0.7.6-contract.md`，分配 Agent Teams；不要把计划阶段的猜测写进代码或文档结果。
5. 先运行现有门禁作为基线：`check_copy`、`core_test`、`select_test`、`automation_test`、`interaction_test`、`scene_probe`、`e2e_v07 --static-only`；记录真实数字。

## 1. 不可变约束

- 单文件 HTML；three.js r158 构建时内联；运行时零网络；3D 第一人称硬性；无 2D/物理引擎/跳跃/重力/实时阴影/后处理/PBR/外部素材/CDN；英式拼写。
- 游戏内无操作按钮；科技板是实体板；Sugar Rush 120 s；三挑战；F1–F5 + credits 一字不差；save v6（除非证明必须升版本，先问用户）。
- 不新建浏览器 profile/`--user-data-dir`/不触发 Windows 登录；默认不启动 Chrome/Edge。视觉/浏览器验收仍 HELD；软件审查渲染 `tools/soft_render.py` 只用于模型/动画审查，不是浏览器验收。
- 不提交 `.tmp`/截图/临时报告/构建缓存；不伪造测试/验收/演出信息；人工项缺失就如实留白。
- 写作用域不重叠；Lead 负责构建、集成、测试、git、文档、prompt log；组员不 commit、不写 `game/`/`docs/`。
- **体积**：当前 1,446,840 B；用户已把项目上限改为 **5,000,000 B**。本轮新增几何/动画/探测器模型按 5 MB 以内实现；超过 5 MB 先裁旧兼容/QA/重复几何，仍超则停下给用户精确超量和选项，不得擅自 gzip/压缩/改预算。

## 2. 用户本轮 6 点需求（原文）

1. 板条箱按 2×2×2 箱子大小真实建模，箱子也按照长宽高各二来摆。
2. 继续优化检查开箱的建模和动画，会穿模和透视。而且箱子建模视觉不正确，感觉少了一两个面。
3. 手上拿着已拆封巧克力时自动放到托盘。
4. 托盘的巧克力上限 ×3。
5. 探测器要可以右键拿在手上，实时指示金奖券位置。
6. 优化金奖券的建模，目前是偏黑偏暗。

## 3. 当前实现基线（v0.7.5，先读代码确认，不要只信本段）

### 3.1 板条箱/箱子

- `src/tuning.json`：`crate {w:1.19,h:0.74,d:0.49}`；`chocolateBox {w:0.572,h:0.35,d:0.222}`；`pile {crates:50, boxesPerCrate:8, chocolatesPerBox:60, grid:[3,2,10]}`。
- 当前开壳展示**不是**真实 2×2×2：`src/world/pile.js` 使用 `OPEN_BOX_SCALE ~0.40` 的缩小箱体，`OPEN_BOX_GRID {cols:4, rows:2}`，4×2 展示；这是上一轮为了“8 箱可读”做的 inset display。
- 尺寸本身理论上接近容纳 2×2×2 全尺寸箱：内宽约 1.144（2×0.572）、内高约 0.70（2×0.35）、内深约 0.444（2×0.222），当前外尺寸只多约 4 cm 余量。**真实建模**需要把箱壁厚、间隙、取箱手指空间算进去，不能只是把 8 个缩小箱改回全尺寸而不改开壳/碰撞。
- 当前开壳为 slatted 自定义几何（约 85 quad / 510 vert）；QA `scene_probe` 有 `crate_readable_boxes`、`open_shell_wood`、8 箱/`rearVisible`/`topOpen`/`shellOccluders` 检查。用户仍看到穿模/透视/少面，说明现有正面/背面/材质 side/深度写入或箱体面拓扑还有问题。

### 3.2 开箱动画

- 开壳有约 320 ms 沉降 + 木板抛飞/木屑；打开后 8 个箱体显示。
- 需要排查：closed crate 实例与 open shell 同帧出现、箱体与壳面共面 z-fighting、箱体背面剔除/材质 side、箱体缺面、箱体与壳壁/内衬穿插、开壳动画期间缩放的包围体/碰撞体不同步。

### 3.3 手部已拆封巧克力

- `src/core/state.js` 的 `unwrapHeld` 在托盘已解锁且容量足够时，目标已是 `"tray"`；`interaction.completeUnwrapHold` 会走该逻辑。但“手上拿着已拆封巧克力”（例如从桌面裸堆/托盘拿起、或某些路径拿在手上）目前仍可能需要右键手动放到托盘；需要用户确认触发范围。
- 不要重复结算 FOIL；托盘容量检查必须走 core；手/托盘数据守恒。

### 3.4 托盘容量

- 当前 `layout.table.tray.capacity` = **24**；`state.js TRAY_CAPACITY` 上限 24，`pile.js TRAY_CAP` 上限 24，`interaction.js TRAY_CAPACITY` fallback 24，HUD 显示 `/24`；托盘视觉为 3 列 × 2 行 × 4 层 = 24。
- 用户要求 **×3 = 72**。需要改 core/tuning/pile/interaction/hud/copy/tests；托盘布局需能真实看到 72（例如 3×2×12 层或重新设计堆叠网格），并检查 `TRAY_CAP_VIS`、InstancedMesh cap、拿到/放下/倒出/自动导出、save normalize、HUD、`trayFull` 提示、C1/C2/C3/自动化/平衡。
- 托盘容量变大可能显著影响经济/时间（尤其自动导出与 tray-min 策略）；本轮不改冻结成本，但必须重新跑 balance，报告真实数据；若 user-visible 目标被打破，先报告而不是擅自改成本。

### 3.5 探测器

- 当前 `src/world/magic.js`：固定桌面 prop `foilDetector`，位置 `(2.65, 0.15)`，一个不可见的 `userData.type="detector"` 代理；`getDetectorHint(state, player)` 返回 arrow/range（NEAR ≤3 m），`interaction` 用 `type==="detector"` 显示 HUD 提示，**没有拿在手上/可移动状态**。
- 用户要右键拿起探测器，实时指示金奖券位置。需要设计并实现：拿起/放下、手持模型/HUD、实时 needle/arrow/距离、与糖/箱子手的互斥、pause/lock 丢失/存档、QA。探测器只在已购买时存在。
- 不要让探测器变成新的“自动寻路/自动胜利”；仍要求玩家走到/瞄准金券。规则层核心金券不变。

### 3.6 金券

- 当前 `src/world/pile.js` 的金券为金色糖纸巧克力条：`goldWrapper` clone + `emissive:0x6b4a10` / `0x5b3d0a`，在软件渲染/游戏里可能显得偏黑/暗；有 warm glow/halo，但可能被材质/贴图压暗。
- 需要检查 `materials.js` 的 `goldWrapper` 纹理/颜色、Lambert vs Basic/emissive 强度、灯光、渲染顺序/透明、阴影；把它做成明显明亮的金色票券，不要靠过曝整屏。

## 4. 建议实现方向（计划阶段再定，不要直接照抄）

### 4.1 板条箱真实 2×2×2

- 用 box 真实尺寸反推木箱内净尺寸：`interior = 2*box + clearance`，外尺寸加板厚/角木；建议参数化，不再硬编码视觉缩放。
- 8 个箱子按 `x/y/z` 各 2 个放置（2×2×2），每个箱子保持真实 `chocolateBox` 全尺寸；不得再用 0.40 缩小的假展示。
- 若开壳只开一个侧面，物理上后 4 箱会被前 4 箱遮挡；不要用缩小/贴图假解决。需要在计划中决定真实开口策略：打开相邻两面/掀盖，或允许从开口看到真实纵深；所有可见箱子必须有完整六面/正确背面。
- 同步改：50 箱堆 pitch/位置/碰撞、`cratesOpened/boxes` 数据、开箱可见性、取箱实例、`scene_probe` 的 8 箱可读性/射线/包围盒检查；不得只改视觉导致碰撞/取箱错位。
- 检查是否需要移动整堆/工作三角/玩家可达性；布局变化可能影响平衡，记录数据。

### 4.2 开箱建模与动画

- 为 closed crate / open shell / box prop 分别建立清晰几何 + 正确 normals；默认 `FrontSide` 时确保外表面朝外、内表面有实际内壁；需要双面时只对必要面使用 `DoubleSide` 并验证不遮挡箱子。
- 删除共面/重叠面、过薄的 liner 面、透明面交叠；统一 depthWrite/renderOrder；开箱动画期间 closed instance 与 open shell 不能同帧重叠。
- 箱子必须六面完整（开顶箱则 floor+4 walls+lid 的可见面正确），不能“少一两个面”；用 QA 检查每个箱体 front/back/top/bottom/side 可见面。
- 开箱时增加真实面板掀飞/盖子打开；动画不能穿墙/穿相邻箱/穿玩家；开壳完成后包围体/碰撞体/取箱 proxy 同步。
- 用 `tools/soft_render.py` 以多个视角审查，再写浏览器无关 raycast/包围盒测试；最终仍以用户手动浏览器验收为准。

### 4.3 已拆封巧克力自动进托盘

- 明确触发：手上持有 **bare** 巧克力且托盘已解锁、有足够空格时，自动放入托盘（无需额外右键）；若托盘满/未解锁，留在手上并提示。
- 与现有 `unwrapHeld` 自动目标统一，不重复 +FOIL、不复制数据；玩家可抢/关闭托盘时保持守恒。
- 加 QA：拿裸糖→自动托盘、托盘满→留手、未解锁→留手、FOIL 不重复、HUD/tray count 正确。

### 4.4 托盘容量 72

- `layout.table.tray.capacity = 72`；core 校验、save normalize、pile cap/visual、interaction/hud/copy/tests 全部同步。
- 真实几何：72 = 3×2×12 层（或评估更合理的 4×3×6），托盘外框/内衬高度与巧克力堆叠不能穿模；检查取/放/倒箱/自动导出时逐块位置。
- 跑 balance 1000×3（slow/normal/fast + full clear），报告托盘扩容后的真实 p50/p95；若偏离目标，报告而不是擅自改成本。

### 4.5 手持探测器

- 交互：已购买探测器时右键拿起；再次右键/按键放下或放回桌面（计划中定义）；拿起后不能同时拿箱子/巧克力时要给明确提示；不新增游戏内按钮。
- 视觉：手持探测器模型（可复用/精简桌面 detector model），指针/箭头实时指向金券（或隐藏容器）方向；距离/NEAR/FAR 可保留 HUD；不能穿墙显示精确 xyz 作弊信息。
- 状态：walk/look/pause/lock loss/存档/CONTINUE；检测目标仍由 `GW.core.golden` 提供，探测器不拥有金券规则。
- 性能：手持时只多一个低模探测器，不能复制整套桌面 detector 的 draw call/proxy。

### 4.6 金券建模

- 亮金色票券/金糖纸巧克力条，明确的高光/边缘光；不要把金色做成黑褐；检查材质贴图是否把 base color 压暗。
- 保持现有安全点 (2.0,0.2)/380 ms 升起/箱外显示；可调整大小/比例/暖光强度；确保在仓库灯光下仍可读。
- QA：从玩家视角检查金色材质/base color/emissive/亮度（可采样像素/材质数值），并保留浏览器无关 raycast/外置容器检查。

## 5. 需要用户在下轮计划中确认的问题

1. 板条箱真实 2×2×2：允许把箱堆单箱外尺寸轻微增大/重排吗？是否允许改变 50 箱堆总footprint/工作三角？开箱开口策略：只开一侧（后四箱可能被前排遮挡）还是开侧面+顶盖/相邻两面（更真实可读）？
2. “已拆封巧克力自动放托盘”：是仅拆糖完成后自动，还是任何时候手拿 bare 巧克力都自动？托盘满/未解锁是否留手？
3. 托盘容量 72 的视觉堆叠方式；是否接受因容量变化导致平衡数据变化（不擅自改成本）。
4. 探测器拿起/放下方式（右键拿起后再右键放下？放回桌面？），手持时是否允许同时做其他动作，HUD 显示格式。
5. 金券偏好的视觉风格（明亮金票/金糖纸巧克力条/暖光强度），是否允许加一点发光边缘。
6. 体积：用户已把项目预算改为 **5,000,000 B**；本轮按此实现并记录实际大小，无需再受旧 1.45 MB 上限约束，但不得 gzip/压缩。

## 6. 测试/验收（计划批准后冻结）

- `node --check` 所有改动 JS；`py_compile` 所有 tools。
- `core_test` / `select_test` / `automation_test` / `interaction_test` / `scene_probe` / `e2e_v07 --static-only` / `check_copy` 全绿；新增 8 箱真实几何、开箱不穿模/不透视、裸糖自动托盘、72 托盘、手持探测器、金券亮度检查。
- 重新跑 `balance_sim.py --runs 1000` ×3 seeds，记录真实 p50/p95；不伪造 PASS。
- build ≤ 用户批准预算；记录 B/sha256/行数/1 inline script/0 external。
- 浏览器运行验收仍 HELD：不启动/新建 profile；最终画面由用户手动验收。软件审查渲染只作证据，不是浏览器 PASS。
- 不 tag release、不宣布最终完成；人工项（真人 5 局、教室 fps、M4、M1/M2 手工修改）继续留白。

## 7. 建议先读/先跑的文件与命令

```text
docs/17-v0.7.5-polish-contract.md
docs/16-v0.7.4-contract.md
docs/03-gdd.md
docs/02-standards.md
docs/06-v0.7-revision-backlog.md
src/world/pile.js          # crate/open shell/box props/table box/tray/golden
src/world/scene.js         # east window/room/colliders
src/world/magic.js         # detector prop/hint
src/world/interaction.js   # detector/tray/take box
src/world/drag.js          # tray hand carry
src/core/state.js          # unwrapHeld/tray capacity/golden
src/tuning.json
tools/scene_probe.py
tools/soft_render.py
```

基线门禁（v0.7.5）：check_copy OK；core 634/0；select 134/0；automation 339/0；interaction 186/186；scene_probe 469/469；e2e static 45/0/0；build 1,446,840 B。

---

（复制到上面「建议先读/先跑」结束即可；下面不是提示词正文。）

## 附：v0.7.5 检查点保存信息

- tag：`v0.7.5-checkpoint`（本轮保存；非 release/acceptance tag）。
- build：`game/the-golden-wrapper.html` 1,446,840 B / sha256 `13f538cc12450968a3cdd1c13ef9cae05aaca2f9263aff29f471f5d982ef63f2`。
- 浏览器/视觉验收：HELD；本轮未启动 Chrome/Edge、未新建 profile。
- 已知未做：真人 5 局、教室 fps、M4、M1/M2 手工修改。
- 下一轮需求：本文件 §2 的 6 点；实现前先只读探索、给计划并等用户批准。
