> **历史文档（已被 [docs/14-v0.7.3-contract.md](14-v0.7.3-contract.md) 与 [docs/13-history.md](13-history.md) 取代）。仅用于追溯，不作为当前实现依据。**

# 新对话开始提示词（交接用 — v0.4 历史版）

> 2026-10-31 检查点：本轮实现已到 M3（tag `v0.6-inspection`），M4 暂停。**下一轮 v0.7 大仓库改版请使用 [docs/07-next-conversation-prompt.md](07-next-conversation-prompt.md)**；本文件保留第一轮交接记录，不要直接用本文件的旧环境假设开始大改。

用法：新建对话 → 开启**计划模式** → 把下面「提示词正文」整段复制粘贴 → 发送。
预期行为：新对话里的 Lead 会先只读探索（看文档、查 git、验证 three.js 方案），然后给出可执行计划；你批准后才开始写游戏代码。

本轮交接时仓库状态：`main` 分支，文档 v0.4 实现合同，最新 tag `v0.3-prep`（其后会有实现里程碑 tag）。最新提交以 `git log --oneline --decorate` 为准。

---

## 提示词正文（从这里开始复制）

# 任务：实现 EAP AI Foundations 项目《The Golden Wrapper》（3D 第一人称单文件游戏）

## 你的角色与本轮目标

你是这个项目的 Lead 工程师。工作目录：`C:\Users\Chace IV\OneDrive\桌面\EAP Project`（Windows，OneDrive 目录）。

现状：前期设计与文档已完成（v0.4 实现合同），M1 起进入实现。本轮目标：交付一个可提交、可现场演示的 3D 第一人称单文件游戏。

**我现在在计划模式。** 请先只读探索与验证（读全部文档、检查 git、确认 three.js 获取与内联方案、确认浏览器与 WebGL 条件、确认 file:// 下的 Pointer Lock 行为），**不要写游戏代码**。探索完成后给我一份可执行计划：阶段划分、任务拆分、Agent Teams 分工（写作用域不重叠）、每阶段验收标准、并行点、风险与应对。我批准后你再开始实现。

## 必读（按顺序，全文读，不要跳）

1. `README.md`
2. `docs/03-gdd.md` —— 唯一设计依据。重点：§3 世界与交互、§4 工序、§5 经济、§6 科技树、§7 挑战、§8 金券、§9 数值、§10 3D 方案、§13 架构、§14 风险
3. `docs/01-project.md` —— 范围、里程碑、风险、待确认信息
4. `docs/02-standards.md` —— 代码 / 交互 / 文案 / 素材 / Prompt 记录 / Git / 测试规范
5. `docs/04-prompt-log.md` —— 实现阶段必须边做边填
6. `Winter Concert AI Project.docx` —— 课程原始作业 brief

## 不可更改的设计决策（已与用户确认，不要重新讨论）

- 产品是 **Game**；**3D 第一人称**：视角自由转动、玩家自由行走（房间内有边界、**无跳跃**）。
- **游戏内零按钮**：准星中心选中 + **左键**执行工序 + **长按右键拖动**（物体拖不出桌面）。科技升级在墙上的**实体科技板**上用准星点击购买。
- **单货币 = 糖纸（FOIL）**。巧克力与糖纸 1:1；巧克力改为物品：**左键吃 → Sugar Rush 120 秒**（动作 ×1.6、自动 ×1.25），**buff 期间不能再吃**；**右键把整托巧克力拖进回收压机 → 每块 +1 糖纸**。
- **单文件 HTML**；three.js **r158（MIT）构建时内联**，运行时零网络请求；文件约 1MB 可接受。
- 不使用物理引擎、重力、跳跃、角色模型、实时阴影、后处理、外部图片/音频/字体文件、CDN。
- **3D 是硬性交付内容，没有 2D 降级方案**；遇到问题就与组员反复调试，不许偷偷改回 2D 或砍玩法。
- 演出信息只写已确认事实：`11 December`、`Grand Theater, our school`、`Winter Concert`、`Charlie and the Chocolate Factory`，票务用指路句 `Tickets: ask the concert committee`；**不得编造时间、价格、阵容**。
- 游戏内英文（英式拼写）；credits 必须含设计者、AI 工具与版本、**three.js r158 + MIT 许可**、素材声明、无版权角色声明、字体声明。
- Design rationale（300–400 词）与演讲**正文本人写**：你只给结构、提纲和语病检查，不代写。

## 已核实的环境事实

- Windows；仓库在 OneDrive 下，`main` 分支；当前文档 tag `v0.3-prep`（v0.4 实现合同已提交）。
- 系统 Python 3.13（命令 `python`）。项目脚本只用标准库；**不要用 PowerShell 写逻辑**，需要脚本就用 Python 文件 + `subprocess`。
- Node v24.21 / pnpm 11.28（DSH 自带路径）。网络可达 npm / unpkg / jsdelivr，`three@0.158.0` 可获取（HEAD 200）。
- 浏览器：Chrome `C:\Program Files\Google\Chrome\Application\chrome.exe`；Edge `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`。
- 文件系统为 danger-full-access；不要请求沙箱升级。

## 实现方式要求

- **用 Agent Teams**：你（Lead）+ 2–4 个组员。按写作用域拆任务（例如 scene/ 与 interaction/ 分开），共享任务板记录 owner 与 write scope；你负责集成、跑测试、提交 git。
- **灰度推进**：先做 M1 垂直切片（内联 three.js + 房间 + 行走与边界 + 准星交互 + 一只木箱完整六道动作 + 糖纸计数），真机跑通后再堆内容。每一步都要能玩、能 commit。
- **Git**：Conventional Commits；里程碑打 tag；一次提交只做一件事；不提交临时文件。
- **Prompt Log 必须边做边记**：每条真实 prompt 原文、工具、输出摘要、判断、下一步；迭代 ≥3 条（R1–R3）；手工修改 ≥2 条（M1–M2）；记入 `docs/04-prompt-log.md`。
- **测试**：每阶段用 Edge 与 Chrome 各跑一遍；1280×720 无滚动条；断网可玩；控制台无报错；结果记入 `docs/02-standards.md` §11。不声称"已验证"而没有实际运行。
- **文档同步**：实现与文档不一致时，先改文档再改代码（或同一次提交里同步改）。发现文档内部矛盾直接指出。

## 验收标准（全部必须达标）

- 单文件双击可玩、离线、Edge/Chrome；1280×720 不滚动；教室机器实测 fps ≥ 30。
- 六道动作 + Sugar Rush 120 秒全可用；13 个科技节点可购买且场景有可见变化；三个挑战可连续完成；金色糖纸可被准星命中并夺取。
- 普通玩家 5 局通关中位数 **3:20–3:40**，全部 **≤ 5:00**（先用 `tools/balance_sim.py` 校准并写入 `TUNING`）。
- 4 条事实 + 1 条指路句在标题页 / 事实板 / 结局页可见；credits 完整。
- `CONTINUE` 与 `DEMO` 都能载入且互不覆盖，`DEMO` 直接进后期状态（演示用）。
- 结局页可回到新局；控制台无报错。

## 探索阶段请先回答

1. three.js r158 的获取与内联方案：下载地址、完整性校验、内联后 `file://` 是否正常、最终文件体积。
2. Edge / Chrome 在 `file://` 页面下 `requestPointerLock` 能否成功；失败时键盘转向降级是否可行、怎么验证。
3. 现有 git 状态与四份文档是否自洽；有冲突或过时处直接列出。
4. M1–M6 的详细计划：每阶段做什么、谁做、验收标准、先后依赖与可并行点。
5. 你认为计划里最大的 3 个风险，以及对应的调试/验证手段。

## 明确不要做

- 不要重新讨论设计方向（已定稿），不要引入外部素材/字体/音频/CDN，不要改成 2D 或砍玩法。
- 不要代写设计说明正文与演讲稿正文。
- 不要编造演出信息、不要编造 prompt 记录。
- 不要把临时文件或构建中间物提交进仓库。

---

（提示词正文结束）
