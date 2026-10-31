# v0.7 实施/收尾交接提示词 — 大仓库 / 箱堆 / 箱中箱 / 鼠标加固

版本 v0.5.0 · 2026-10-31 · 状态：v0.7 **实施中**（计划已批准）；稳定可玩历史为 M3 / tag `v0.6-inspection`；M4 暂停且未完成

> 用法：新对话 → 计划/执行模式 → 先读本文件与 docs/03、06、08、09；不要重新讨论已冻结的方向，按剩余任务继续实现/验收。
> 如果本文件被读取时 v0.7 已完成并 tagged，`git log` / `git tag` 与 docs/02 最终测试记录优先于本文的“进行中”措辞。

## 1. 先看什么

1. `git status` / `git log --oneline -10` / `git tag`；
2. `docs/03-gdd.md` v0.5.0（当前设计：14×10×5、50 箱堆、箱中箱、左右键、14 节点、金券块单位、save v2、鼠标）；
3. `docs/06-v0.7-revision-backlog.md`（最终决策/已知限制）；
4. `docs/09-v0.7-interface-contract.md`（**接口合同，实现与测试的唯一依据**）；
5. `docs/08-mouse-diagnosis.md`（鼠标：工程加固 + 用户环境未验证）；
6. `src/` 与 `tools/`（构建、balance_sim、core_test、e2e_v07）。

## 2. 已冻结、不要重开

- 3D 第一人称、单文件 HTML、three.js r158 内联、运行时零网络、无物理/跳跃/实时阴影/后处理/外部素材/CDN、英式拼写。
- 场景 14×10×5；**箱堆不是箱墙**，50 箱靠正常仓库墙阶梯堆放；50×8×60 = 24,000 块；只渲染可见实例；空箱虚化消失。
- 经济不按总量重算：1 巧克力 = 1 FOIL；T1/T2/T3 现有成本/前置/autoRates 保留；24,000 是冗余库存；不要求清空。
- **自动化本轮保留旧行为/视觉/速率**：不扣箱堆库存、不做新分层映射；这是已知临时限制，后续重做。
- 左键掀板/开箱/拆巧克力；右键拾取/放下巧克力箱（只桌面）+ 拖拽托盘；拿箱不用拖拽。
- 第 14 个 T1 节点 `t1-stack`：容量 3，成本 18 FOIL，前置 crowbar。
- 单主窗、门外/门上方无窗；窗外 3 层 Canvas + 视差/模糊/雾假景深；准星只一个点。
- 鼠标：单一 canvas lock、raw 优先、隐藏光标、锁后 grace/settle/尖峰过滤、瞬态 CLICK TO LOOK 重试、Q/E/R/F 仅真实失败；**用户真实环境未验证**，不得声称已修复。
- F1–F5 演出信息一字不改；不编时间/价格/阵容。
- M1–M3 tag 保留；M4 不声称完成；人工 5 局/教室 fps/M1-M2 手工修改不代填。

## 3. 当前实施进度（以实际文件/构建为准）

- 文档：docs/03 v0.5.0、docs/06 最终决策、docs/08 诊断、docs/09 合同、docs/01/02/04/README 已更新；docs/05 为历史；docs/07 为本文件。
- 构建：`tools/build_game.py` 已把 `world/pile.js` 加到 objects 后、fx 前；`game/the-golden-wrapper.html` 在每次集成时重建（最终 size/sha 以构建输出为准，勿沿用 M3 `623dd026…`）。
- core：rules-dev 完成 state v2 / pile API / hunt 块单位 / save v2 + v1 迁移 / tuning v2；core_test **397/0**；balance_sim **PASS**（normal p50 3:35 / p95 3:39；slow p95 4:49；fast p50 3:01）。
- world：scene 14×10×5/单窗/无门玻璃/anchors/getSceneQA 已绿；`pile.js`（GW.world.rig）完成，Node stub 测试 135/135；objects 自动化-only；M3 HEAD 117 meshes → v0.7 97 meshes。
- interaction：input.js raw/隐藏光标/grace/settle/startup/noise/瞬态重试/getDiag；interaction.js/drag.js/hud.js 新流程已集成到当前快照；`node --check`、COPY/rig API 静态扫描通过。**浏览器冒烟待授权**。
- QA：`tools/e2e_v07.py` 已有 `--static-only`；当前快照 static 24/0；完整 Chrome+Edge 运行 **HELD**；旧 `tools/e2e_test.py` 保留为 M1–M3 历史 harness；M4 五连跑不纳入 v0.7 验收。
- 当前集成 build：`game/the-golden-wrapper.html` 1,039,939 B / sha256 `ebedefd3…`（static 24/0、core 397/0、balance PASS；**浏览器 HELD**）。旧快照 `.tmp/build/lead-v07-current.html` 1,039,860 B / `7af3f044…`。

## 4. 剩余任务（按顺序）

1. **P0 鼠标收尾**：interaction-dev 加长 grace/startup budget/小噪声过滤；headed Chrome+Edge 5–8 次重复 lock 无 warp 跳变；物理输入可用；`?qa=1&mouse=plain` 供 CDP 视线测试；用户环境仍留白。
2. **P2/P3 rig + flow**：world-dev 完成 `GW.world.rig`（50 箱 InstancedMesh、暴露规则、1 打开板条箱/8 箱、1 打开巧克力箱/顶层 6 块、5 桌面槽、托盘 24、压机、金券、空箱淡出、per-crate collider、getInteractables/getRigState）；interaction-dev 完成左右键状态机/HUD/getManualState；Lead 集成 boot/board/copy。
3. **P4 经济/金券/存档/平衡**：rules-dev 完成 balance_sim 校准与 core_test；确认 C1→C2→C3、save v2/v1、DEMO、无软锁、24,000 数据/可见上限。
4. **P5 QA/文档/收尾**：qa-dev 跑 e2e_v07 Chrome+Edge、1280×720/1920×1080/DPR、离线、console、fps、截图；Lead 修集成、跑 build/check_copy/core_test/balance/e2e、记录最终 size/sha、更新 docs/02 测试表/README/04 真实行、提交并 tag `v0.7-warehouse`（**不是最终提交**）。
5. **人工项**：真人 5 局、教室 fps、M1/M2 手工修改、用户真实鼠标验证 —— 谁都不能代填；做不到就留白。

## 5. 构建/测试命令

```text
python tools/build_game.py
python tools/check_copy.py --build game/the-golden-wrapper.html
python tools/core_test.py
python tools/balance_sim.py --runs 1000
python tools/e2e_v07.py --browsers chrome,edge --build game/the-golden-wrapper.html
```

- 快照放 `.tmp/build/`，报告/截图放 `.tmp/qa/`；不提交 `.tmp`。
- 每步集成 build 必须真机可玩、Chrome+Edge、console 无 error/warning、断网、1280×720 无滚动。
- 不要用 M4 五连跑失败当游戏 bug；不要把 headless FPS 当教室 fps。

## 6. 验收措辞

- 可写：“自动验收 X PASS / 0 FAIL / 0 SKIP；build … B / sha …；Chrome/Edge；console 干净；离线。” 必须附真实数字。
- 不可写：“鼠标已修复”“最终验收通过”“M4 完成”“真人 5 局达标”“教室 fps 达标”。
- 用户真实环境鼠标：`?diag=1` 截图/录屏后另行确认；在那之前只写“工程加固，真实环境未验证”。
- 自动化：写“保留 M2/M3 行为，未接新分层/未扣库存”，不要写成“自动化已整合”。

## 7. 关键文件

- 设计：`docs/03-gdd.md`；决策：`docs/06`；接口：`docs/09`；鼠标：`docs/08`。
- 代码：`src/core/{state,economy,hunt,challenges,save}.js`、`src/world/{scene,materials,objects,pile,fx,board,interaction,drag,hud}.js`、`src/input/input.js`、`src/boot.js`、`src/tuning.json`、`src/copy.json`、`src/shell.html`。
- 工具：`tools/{build_game,check_copy,core_test,balance_sim,e2e_v07,e2e_test}.py`。
- 不含 `.tmp` 的任何产物。

（提示词正文结束）
