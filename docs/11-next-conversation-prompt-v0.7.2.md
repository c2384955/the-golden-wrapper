> **历史文档（已被 [docs/14-v0.7.3-contract.md](14-v0.7.3-contract.md) 与 [docs/13-history.md](13-history.md) 取代）。仅用于追溯，不作为当前实现依据。**

# 下一对话开始提示词 — v0.7.2 物理比例 / 动画连贯 / 箱内堆叠 / 窗外建模 / 冷却与拾取

版本 v0.5.2 · 2026-10-31 · 状态：**已执行（代码/静态完成，浏览器验收 HELD）**

> **执行结果（2026-10-31）**：六项优化已实现；build `1,243,080 B / sha256 99c84f11…`；check_copy OK、core 605/0、select 122/0、interaction 138/138、static 29/0、balance PASS（normal 3:36/3:39；slow p95 4:35；fast 2:57）。Chrome/Edge 运行验收仍 **HELD**，未打新 tag；人工项留白。

> 用法：新对话 → 计划模式 → 把下面「提示词正文」整段复制发送。
> 当前检查点（上一轮保存）：tag `v0.7.1-checkpoint`（代码 build 对应 commit `6e54a2d`），build `game/the-golden-wrapper.html` 1,087,135 B / sha256 `96277dde…`。
> **注意**：Chrome/Edge 运行验收仍为 **HELD**（此前自动创建大量浏览器 profile 触发 Windows 登录/密码提示，导致用户账号被锁；之后禁止任何新 profile/headed 自动浏览器测试）。用户可手动验收，或明确授权**单个既有/持久 profile**后再跑。

---

## 提示词正文（从这里开始复制）

# 任务：EAP AI Foundations《The Golden Wrapper》v0.7.2 — 物理比例、动画连贯、箱内巧克力堆、窗外建模、冷却与拾取修复

你是这个项目的 Lead 工程师。工作目录：`C:\Users\Chace IV\OneDrive\桌面\EAP Project`（Windows，OneDrive）。仓库 `main` 分支。**token、工具调用、时间均无限制**；请做详细调试、逐项对齐需求、真机反复验证，不要为了省时间走捷径或凭猜测改代码。

当前检查点：tag `v0.7.1-checkpoint`（代码 build 对应 commit `6e54a2d`），build `game/the-golden-wrapper.html` 1,087,135 B / sha256 `96277dde…`。最近稳定历史 tag：`v0.6-inspection`。M1–M3 自动验收已通过；M4 仍暂停/未完成；真人 5 局、教室 fps、M1/M2 手工修改仍未做（不得代填/声称）。**本轮不宣布最终完成，浏览器运行验收还需按下面约束进行。**

## 必须遵守的约束（不要重开）

- 单文件 HTML；three.js r158 构建时内联；运行时零网络；3D 第一人称是硬性要求，无 2D 降级；无跳跃/重力/物理引擎（新优化点里的“物理感”用脚本化动画实现，不引入物理引擎/外部库）；无实时阴影/后处理/PBR/外部素材/CDN；英式拼写。
- 演出事实只写 `11 December`、`Grand Theater, our school`、`Winter Concert`、`Charlie and the Chocolate Factory`、`Tickets: ask the concert committee`；不编造时间/价格/阵容/年份。
- 游戏内无按钮；科技板为实体板；单货币 FOIL；1 巧克力 = 1 FOIL；Sugar Rush 120s；三层挑战；F1–F5 + credits 保持。
- **浏览器安全**：不得新建浏览器 profile、不得用 `--user-data-dir` 反复启动、不得触发 Windows 登录/密码提示/自动登录。Chrome/Edge 验证只用：用户手动打开，或用户明确授权后使用**一个既有/持久 profile**；默认不启动浏览器。此前因大量新 profile 已导致用户 Windows 账号被锁——这是硬性红线。
- 不提交 `.tmp`、截图、临时报告、构建缓存；不伪造测试/验收/演出信息；人工项缺失就如实留白。
- 先只读探索/复现问题，给出可执行计划；用户批准后再改代码（沿用本项目工作方式）。使用 Agent Teams，写作用域不重叠；Lead 负责构建、集成、测试、git、文档、prompt log。

## 先读

1. `docs/11-next-conversation-prompt-v0.7.2.md`（本文件）
2. `docs/03-gdd.md` v0.5.1、`docs/06-v0.7-revision-backlog.md`、`docs/09-v0.7-interface-contract.md`、`docs/10-v0.7.1-acceptance-changes.md`
3. `docs/08-mouse-diagnosis.md`（鼠标停止排查；代码只审计“不主动移动/夹取光标”）
4. `src/` 当前实现、`game/the-golden-wrapper.html` 检查点、`tools/`（build/check_copy/core_test/balance_sim/e2e_v07）
5. `docs/04-prompt-log.md`（真实 prompt 记录；M1/M2 手工修改待用户）

## 本轮优化点（当前检查点未实现，本轮执行）

1. **物体按物理比例**
   - 板条箱、巧克力箱、巧克力等按真实物理比例确定：60 个巧克力（3×2×10）决定巧克力箱尺寸，8 个巧克力箱决定板条箱尺寸，50 个板条箱决定箱堆体积；不要再为了省空间做“反物理直觉”的缩放/比例。
   - 场景大小不够就扩大场景（房间、桌面、箱堆、窗口、门、科技板、自动化设备重摆）；先出平面图/尺寸表/相机构图，再实现。不得砍 50 箱/24,000 总量/3D。
   - 少做“刷新/分层/瞬间补货”等反物理直觉效果；隐藏数据可以只存计数，但**可见物体应保持位置/尺寸连续性**。
   - 需要重新评估单文件体积、mesh/实例上限、性能预算、房间扩大后的交互距离/走动时间；`balance_sim.py` 需按新尺寸/距离重算，仍以 normal p50 3:20–3:40、p95 ≤4:40、slow p95 ≤5:00、fast p50 ≥2:50 为目标（若物理比例导致必须调整，先给数据并让用户确认）。
2. **恢复老版本的拆糖纸动画**
   - 不要“点一下就刷成巧克力”。恢复旧版拆糖纸的可见动画（可参考 git 历史 M1–M3 的 tear/peel 代码），并整体提升动画连贯性；不要瞬间换材质/瞬移/刷新。
   - 糖纸/裸巧克力两种材质要有过渡（飞散、折叠、落下等），仍然无物理引擎/无外部素材。
3. **箱子放桌后变巧克力堆，再从堆里逐个拖拽**
   - 巧克力箱放到桌上后，右键触发一个**打开/倒出动画**，然后箱内巧克力变成桌面上的一堆巧克力（物理感用脚本化堆叠/滚落，不用物理引擎）。
   - 之后从堆里**逐个拖拽**巧克力去拆糖纸；“拖拽”要有连续手感，不能点一下就在盘子里刷新一个。需要重新设计交互/数据/存档/工具/自动化映射，并保持 1 巧克力 = 1 FOIL、C1/C2/C3、Sugar Rush。
   - 允许多个箱/多堆共存；只渲染可见物体；性能与存档必须重新测试。
4. **窗外景深额外建模**
   - 当前分层 Canvas 视差不够；建议在窗外**额外建 3D 几何**（近屋顶、中景建筑、远景天际/塔吊/烟囱/雪堆等低多边形剪影），配合雾/视差/少量粒子做真实纵深；仍无外部素材/后处理/实时阴影，保持性能。
   - 只保留一个主窗，门外/门上方无窗；新几何要低成本（低多边形/合并/实例化），并保留单文件与零网络。
5. **删除/减小操作冷却**
   - 删除左键/右键后的短暂无响应（`actionLockMs`、busy/animation lock 等造成的体感冷却），或减小到不可感知；同时不要破坏动画/状态机一致性。
   - 需要逐项测量每次点击到下一次可操作的实际延迟（浏览器手动或授权后）；不能靠猜。保留防止同帧重复触发的必要保护（例如 1 帧去抖），但与“动画期间完全锁输入”区分开。
6. **修复选取逻辑**
   - 现象：准星/右键总是选到内层板条箱，而不是前方已经打开的板条箱中的箱子。
   - 需要复现并记录 raycast 命中顺序、InstancedMesh instanceId 映射、打开箱/关闭箱 targets、遮挡关系；修复为：优先/只允许前方可见且已打开箱的箱内箱/巧克力，内层被遮挡的板条箱不得抢先命中；多开箱/掀板后仍正确。
   - 用浏览器手动或授权后的 Chrome/Edge 实测；同时加 Node/浏览器无关的 raycast 映射测试（不建真 mesh 也可以测 target 顺序/过滤规则）。

## 保留/不要动

- 老版本稳定 tag 与 `v0.7.1-checkpoint`；不重写历史。
- `src/core` 的规则分层、单文件构建、`tools/build_game.py`、`tools/check_copy.py`、`tools/e2e_v07.py --static-only`、`tools/core_test.py`、`tools/balance_sim.py` 测试链。
- 鼠标代码只审计“不主动移动/夹取光标”；不要继续排查鼠标（用户已明确停止）。
- 自动化环节仍保留旧行为/不扣库存（除非本轮用户明确要求重做，但至少先问，不要顺手改）。
- credits/Design: Chace、F1–F5 文案、无版权声明。

## 交付/流程

1. 先只读探索并复现（尤其拾取 bug、冷却、当前尺寸）；给用户可执行计划（场景尺寸/物理比例表、平面图、动画方案、箱堆数据/交互、窗外几何预算、冷却测量、选取修复方案、测试计划、工期）。
2. 批准后按 Agent Teams 分工；每步集成 build 真机可玩；写作用域不重叠；Lead 构建/集成/测试/git/文档/prompt log。
3. 每步 Chrome/Edge 验证按上面浏览器安全约束；1280×720 无滚动；console 无 error/warning；断网；FPS ≥30（本机；教室 fps 未测如实留白）。
4. 数值用 `balance_sim.py` 校准；所有测试数字真实；人工项缺失不声称。
5. 文档先改再改代码：GDD/standards/backlog/README/prompt log/接口合同更新；最终 build 大小/sha256 重新记录。
6. 完成后保留 M1–M3 与 `v0.7.1-checkpoint`；新增版本 tag 只在用户手动/授权浏览器验收通过后；不把“自动/静态测试通过”写成最终验收。

## 明确不要做

- 不重开 3D 第一人称/单文件/无按钮/单货币/Sugar Rush；不用 2D 或砍场景规模退让。
- 不引入物理引擎/外部库/CDN/外部素材；不用实时阴影/后处理。
- **不创建新浏览器 profile、不触发 Windows 登录、不自动尝试密码**；这是账号安全红线。
- 不伪造测试/结果/演出信息；不代填 M1/M2 手工修改、真人 5 局、教室 fps、M4。
- 不把 M4 harness 五连跑失败当游戏玩法 bug。
- 当前检查点只代表上一轮保存的代码；本轮执行以上优化点。

（提示词正文结束）

---

## 附：当前检查点核对

- 分支/tag：`main`；`v0.7.1-checkpoint`（本轮新增；**不是最终提交**）。
- build：`game/the-golden-wrapper.html` 1,087,135 B / sha256 `96277dde…`。
- 浏览器无关：core 435/0、balance PASS（normal p50 3:37/p95 3:45；slow p95 4:52；fast p50 2:51）、static 27/0、world Node 238/238、interaction Node 186/186、cursor guards 12/12。
- 未做：Chrome/Edge 运行验收（HELD）、真人 5 局、教室 fps、M4、M1/M2 手工修改。
- 以上为真实结果；优化点 1–6 尚未执行，下一轮从只读/计划开始。
