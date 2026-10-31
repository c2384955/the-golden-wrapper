# 规范文档 — 写作 / 代码 / 交互 / 素材 / Prompt / Git / 测试

版本 v0.5.0（v0.7 实施中）· 2026-10-31

本文件是所有产出的"写法规矩"。它只服务一个目的：**让交付物满足课程要求、不踩评分表的坑，并且不会因为技术选择而返工。**

---

## 1. 总则

1. `docs/` 是唯一事实来源；设计变更先改文档，再改代码。
2. 文档正文中文，游戏内界面与英文交付物英文。
3. 任何未确认的演出信息不得写进成品（规则见 [GDD](03-gdd.md) §11.4）。
4. 完成 = 满足课程 4 项交付物 + 通过第 10 节自检清单。

---

## 2. 文档规范

| 项目 | 规定 |
|---|---|
| 格式 | Markdown（`.md`），UTF-8，文件名 ASCII |
| 结构 | `# 标题` → 摘要 → 编号章节 → 版本记录 |
| 版本 | 每份文档末尾有变更记录，改动必须记一行 |
| 状态 | 文首标注 `状态：设计中 / 实现中 / 已完成` |
| 表格 | 对比、常量、清单用表格；正文不堆长表格 |
| 数字 | 时间 `m:ss`；整数 + 千分位；不要混用全角/半角空格 |
| 术语 | 首次出现给英文原文，之后固定用法（见 §5.1） |
| 交叉引用 | 必须带章节号（如 `GDD §9.3`），不写"见上文" |

---

## 3. 文件与命名规范

```text
game/the-golden-wrapper.html   # 唯一运行时文件（构建产物，含内联 three.js）
src/shell.html                 # 开发期 HTML/CSS 骨架
src/copy.json                  # 所有游戏内文案（游戏与检查工具共用）
src/tuning.json                # 所有数值（游戏与模拟器共用，唯一事实来源）
src/boot.js                    # 启动、菜单/存档、主循环、性能治理
src/core/*.js                  # 规则层：state/economy/challenges/hunt/save
src/world/*.js                 # 表现层：scene/objects/pile/interaction/drag/board/hud/fx/materials
src/input/input.js             # 指针锁定、raw、键盘、降级转向
tools/vendor_three.py          # 下载/校验/清理 three.min.js 并写入 .tmp
tools/build_game.py            # 合并 src + three → game/the-golden-wrapper.html
tools/balance_sim.py           # 数值模拟（仅标准库）
tools/core_test.py             # core 纯规则测试（Python 入口 + 本机 Node）
tools/check_copy.py            # 检查事实/文案/版权/外部资源/单脚本/体积
tools/e2e_test.py              # M1–M3 历史浏览器验收（保留，不改）
tools/e2e_v07.py               # v0.7 浏览器验收（新）
docs/0N-*.md                   # 文档（08 鼠标诊断，09 v0.7 接口合同）
```

- 文件名全小写 + 连字符，只用 ASCII；不建空文件夹。
- 最终文件名 `the-golden-wrapper.html` **冻结**。
- `src/` 是开发源码，不是运行时依赖；最终产品仍是一个 HTML、一个内联 `<script>`。
- 临时文件、缓存 tarball、截图、测试报告放 `.tmp/`（已 gitignore），不提交。

---

## 4. 代码规范

目标：单文件、零运行时网络请求、离线可用、3 分钟内稳定 30fps 以上。**保护分数：设计与技术质量 15。**

### 4.1 硬性约束

- **运行时禁止任何外部请求**：无 CDN、无外部字体、无外部图片、无 `fetch`、无 `import`/`type=module` 的外部文件。
- 唯一允许的第三方代码：**three.js**，必须**构建时内联**进 HTML（`tools/vendor_three.py` 完成），版本锁死在 `r158`，MIT 许可与版权声明写进 credits。
- **构建模型**：编辑 `src/`；`tools/build_game.py` 将 shell + `copy.json` + `tuning.json` + core/world/input/boot + 去 warning 的 `three.min.js` 合并为 `game/the-golden-wrapper.html`。最终只有一个 HTML、一个 `<script>`，不提交构建中间物；`src/` 是源码不是运行时文件。
- 唯一允许的第三方代码清理：`vendor_three.py` 只删除 r158 UMD 开头那条构建弃用 `console.warn`（保留 MIT `@license`），因为规范要求控制台无 warning；原 tarball 完整性校验通过后才做该变换。
- 不使用物理引擎、不使用框架、不使用运行时构建产物目录。
- 提交版本不保留 `console.log`。

### 4.2 分层（必须遵守）

```text
src/core/   规则层：state / economy / challenges / hunt / save。禁止 import three.js，禁止直接操作 DOM。
src/world/  表现层：scene / objects / interaction / drag / board / hud / fx。只读 core 的状态，不写规则。
src/input/  指针锁定、键盘、降级转向模式。
src/boot.js 启动、菜单、存档、主循环、WebGL 检测、性能治理。
```

理由：规则层可独立测试、渲染层可并行开发、出问题能快速定位。**3D 是硬性要求，不存在降级到 2D 的方案**；分层是为了把 3D 做稳，不是退路。**core 里出现 `THREE.` 或 `document.` 视为违规。**

### 4.3 3D 与交互实现规则

- 碰撞：只用矩形边界夹取 + AABB 推出，**不写重力、不做跳跃**；箱堆每个非空板条箱一个 AABB，空箱移除碰撞。
- 指针锁定：必须在用户点击后调用 `requestPointerLock()`；单一锁定元素 `#game-canvas`；优先 `unadjustedMovement:true`，失败回退普通；锁定后 400ms 内忽略 movement，再用 settle 安静守卫 + 启动视角预算 + 尖峰/小噪声过滤；**不 warp/夹取/模拟光标**；锁定时用 CSS 隐藏光标；瞬态失败显示 CLICK TO LOOK 并重试，只有真实失败才进入键盘转向（`Q/E` 转、`R/F` 抬低头）。
- 全局阻止右键菜单（`contextmenu.preventDefault()`）。
- 拖动：只拖非箱子可拖拽物（托盘）；位置夹在桌面矩形内缩 0.06m；松手在压机区结算，否则回位；**箱子拾取/放下不用拖拽，只允许桌面放下**。
- 射线检测：每 2 帧一次；命中目标缓存；只对可交互层（exposed crate / 打开箱 / 桌面箱 / 顶层巧克力 / 托盘 / 压机 / 桌 / 板 / 金券）检测。
- 渲染：像素比 `min(devicePixelRatio, 1.5)`；低于 30fps 时自动降到 1.0。
- 禁止：实时阴影、后处理、PBR 材质、骨骼动画、物理引擎、多场景加载。
- 可见实例：50 箱用 InstancedMesh；同时只打开 1 个板条箱/1 个巧克力箱；只显示打开箱顶层 6 块、托盘 ≤24；隐藏 24,000 块只存数据；空箱/空巧克力箱淡出。
- 几何与材质复用：同类物体共享 `BufferGeometry` / `Material`；圆形/方形粒子用对象池。
- 纹理只用 Canvas 2D 程序生成（标签、科技板、事实板、新窗外层），不引入图片文件；窗景用预模糊 + 雾 + 视差，不用后处理。
- 计时：`requestAnimationFrame` + `dt`（上限 100ms）；不用 `setInterval`。
- 文本更新：HUD 只在值变化时改 `textContent`。
- 自动化：v0.7 保留 M2/M3 成本/autoRates/视觉/被动产出；**不扣减箱堆库存、不做新分层映射**；这是已知临时限制，不得写成“已完成自动化整合”。

### 4.4 允许的例外

- WebAudio 生成点击音效（可选，默认关闭；因为"无按钮"原则不提供开关，所以建议直接不做音频）。
- 内联 SVG / Canvas 生成图表，允许。

---

## 5. 游戏内文案规范（英文）

**保护分数：内容准确 15（"English is error-free"）+ 品牌一致。**

- 统一**英式拼写**：`programme`、`colour`、`organised`、`centre`（专有名词按学校官方写法：`Grand Theater`）。
- 界面词：短句、句首大写；准星提示用祈使句或大写短语（`PRY OPEN`、`EAT (+SUGAR RUSH)`）。
- 数字：整数 + 千分位；时间 `m:ss`；速率 `+6 /s`。
- 不用 emoji、不用网络俚语、不堆感叹号。
- **所有文案集中在 `COPY` 对象**，改文字不改逻辑；交付前用 `tools/check_copy.py` 比对页面文本。

### 5.1 术语表（必须全程一致）

| 中文 | 英文（UI） | 备注 |
|---|---|---|
| 板条箱 | crate | 不写 box |
| 板条箱堆 | crate pile | 场景里 50 箱堆；不写 wall |
| 巧克力箱 | chocolate box | 箱中箱；UI 可用 box |
| 巧克力 | chocolate | 单块；1 块 = 1 FOIL |
| 托盘 | tray | 可右键拖动 |
| 压机 | press | 托盘拖入换 FOIL |
| 糖纸（货币） | foil | 唯一货币，HUD 大写 `FOIL` |
| 金色糖纸 | golden wrapper | 通关目标，全小写 w |
| 金券 | golden wrapper / ticket | 玩法上称 golden wrapper |
| 科技板 | tech board / schematic | 墙上那块 |
| 手上堆叠 | box stack | 新 T1 节点；容量 3 |
| 准星 | crosshair | 只一个点 |
| 拖动 | drag | 仅托盘；箱子用右键拾取/放下 |
| 检查模式 | inspection mode | 金券阶段 |
| Sugar Rush | Sugar Rush | 120 秒，期间不能再吃 |
| 第一班 | First Shift | 挑战 1 |
| 自动化产线 | the line | 保留旧行为 |

### 5.2 演出信息标准写法（引用必须一字不差）

| 项 | 标准字符串 | 性质 |
|---|---|---|
| 日期 | `11 December` | 事实 |
| 地点 | `Grand Theater, our school` | 事实 |
| 演出名 | `Winter Concert` | 事实 |
| 主题 | `Charlie and the Chocolate Factory` | 事实 |
| 票务 | `Tickets: ask the concert committee` | 指路句，非事实 |

---

## 6. 素材与版权规范

**保护分数：主题与创意 20（"copies existing characters or images" 会掉到 0–9）。**

- 场景全部由基本几何体（盒子、圆柱、平面）+ Canvas 程序纹理构成，**不引入任何图片/模型/音频文件**。
- **禁止**：原著/电影角色形象、Oompa Loompa、Wonka 人物设计、电影 logo、电影字体、原版金色门票设计、剧照。
- "金色糖纸"作为概念可用（作业主题本身），视觉必须原创。
- 字体只用系统字体栈（CSS 的 `system-ui` 等）。
- **three.js 必须标注**：版本（r158）+ MIT 许可声明，写进结局页 credits 与 README。
- credits 至少包含：设计者、AI 工具与版本、3D 引擎与许可、素材声明、无版权角色声明、字体声明。

---

## 7. AI 使用与 Prompt 记录规范

**保护分数：AI 过程 20。**

- 记录文件：`docs/04-prompt-log.md`（实现阶段生成），列固定：

  | # | 阶段 | 日期 | 工具 | Prompt（原文） | 输出摘要 | 我的判断 | 下一步 / 迭代 |
  |---|---|---|---|---|---|---|---|

- Prompt **原文记录**，不翻译、不改写、不补写；"输出摘要"写事实（生成了什么、哪里错、关键报错文字）。
- **迭代不少于 3 条**（标 `R1` / `R2` / `R3`），对应评分表 Excellent 档的"3+ strong examples of iteration"。作业最低要求是 2 次，我们按 3 次准备。
- **手工修改**单独记录（`M1`、`M2`…），至少 2 条，用于 rationale 的 "what I changed by hand"。
- 禁止编造未发生的交互；记录与最终代码对不上比数量不够更严重。

---

## 8. 测试规范

**保护分数：设计与技术 15 + 3–5 分钟硬规格。**

每次改动至少跑 A 组；提交前 A + B + C 全跑。

### A. 基础功能

- [ ] Edge/Chrome 双击打开能玩，控制台无 error/warning
- [ ] 指针锁定成功在 `#game-canvas`；raw/普通模式；锁定时光标隐藏；失败时键盘转向可用
- [ ] WASD 不穿墙、不穿桌、不穿箱堆、无跳跃
- [ ] 箱堆：50 箱、暴露规则、空箱淡出/移除碰撞与 raycast
- [ ] 左键：掀板/开巧克力箱/拿 1/2/6 块/吃/买/夺金券
- [ ] 右键：拿巧克力箱、只桌面放下、桌面满/手上满提示；托盘拖拽到压机
- [ ] 手 1/3（Box Stack）、桌面 5 槽、托盘 24、只能打开 1 个板条箱/巧克力箱
- [ ] 1 巧克力 = 1 FOIL；Sugar Rush 120 秒；期间不能再吃
- [ ] 科技板 14 节点可买、买不起/前置未满足有反馈
- [ ] 三个挑战可完成，挑战 2 为 3 台机器；金券可被准星命中并夺取
- [ ] 结局页 4 条事实 + 指路句 + credits 完整
- [ ] CONTINUE / DEMO 都能载入，且互不覆盖；v1 存档可迁移

### B. 规格与演示

- [ ] 断网完整玩一局
- [ ] 1280×720 无滚动条；1920×1080 正常
- [ ] Chrome 与 Edge 各玩 1 局
- [ ] 连续 5 局记录通关时间：普通档中位数 3:20–3:40，全部 ≤ 5:00（**本轮未做，不声称**）
- [ ] 教室机器实测：能进游戏、fps ≥ 30（**本轮未做，不声称**）
- [ ] 截图 / 60 秒录屏备份已准备

### C. 3D 专项

- [ ] 视角上下限正常（±80°），不翻转
- [ ] 摄像机高度固定，无抖动/无穿地
- [ ] 单主窗、无门玻璃/门上方窗；窗外 3 层景 + 视差/雾，无后处理
- [ ] 准星只有一个点
- [ ] 箱堆/箱/巧克力可见实例上限；无 24,000 个 mesh
- [ ] 拖动时准星射线与托盘位置一致（无偏移）
- [ ] 快速转视角时射线命中正确（不误选）
- [ ] 低帧率下降级策略生效（像素比降低）
- [ ] 鼠标：单次请求、raw/灵敏度、首尖峰过滤、暂停恢复；**用户环境未验证**

测试记录写在 §11 测试记录表。

---

## 9. Git 规范

- 主分支 `main`；个人项目不建长期分支。
- Conventional Commits：

  ```text
  docs: rewrite GDD for first-person 3D design
  feat(world): add walkable factory floor with bounds
  feat(interaction): crosshair raycast and left-click actions
  fix(input): fall back to keyboard look when pointer lock is denied
  fix(drag): clamp dragged objects to the table top
  chore: vendor three.js r158 inline
  test: record five-run timing results
  ```

- 一次提交只做一件事；提交前 `git status`；不提交临时文件与构建中间物。
- 里程碑打 tag：`v0.3-prep`（设计文档）、`v0.4-vertical-slice`、`v0.5-tech-tree`、`v0.6-inspection`、`v0.7-warehouse`（v0.7 检查点）、`v0.7-balance`（后续 M4）、`v0.9-content-freeze`、`v1.0-submit`。
- v0.7 轮不要新增 `v1.0`；M4 未完成前不把 `v0.7-warehouse` 当最终验收。
- 仓库在 OneDrive 同步目录：大改前先 commit。

---

## 10. 提交前评分自检清单

| 评分项 | 自检问题 | ✓ |
|---|---|---|
| 主题与创意 20 | 有原创的"巧克力工厂夜班"设定吗？有没有角色/logo/电影元素？winter 氛围（雪、暖灯、金色）看得到吗？ | |
| 内容准确 15 | 4 条事实 + 1 条指路句都在？一字不差？英文无语病？ | |
| AI 过程 20 | Prompt log ≥ 8 条？≥ 3 条迭代（R1–R3）？≥ 2 处手工修改记录？ | |
| 设计技术 15 | 3–5 分钟？无 bug？3 个挑战可见？credits（含 three.js 许可）完整？ | |
| 设计说明 20 | 300–400 词？6 个要求点逐条覆盖？≥ 5 个课程词汇？本人写的？ | |
| 演讲 10 | 3–5 分钟？演示不超时？能回答"AI 哪里错、你怎么改"？ | |

> rationale 的 6 个要求点：① 受众 ② 设计选择 ③ 主题如何体现 ④ AI 做得好的地方 ⑤ AI 做得不好的地方 ⑥ 我手工改了什么。

---

## 11. 测试记录（提交前填写）

| 日期 | 浏览器 | 分辨率 | 帧率 | 结果 | 通关时间 | 备注 |
|---|---|---|---|---|---|---|
| 2026-10-31 | Chrome 156.0.8078.48 | 1280×720 | headless ANGLE/D3D11 Intel UHD：title 200.6 / play 240.2 | PASS 130 / FAIL 0 / SKIP 0 | — | M1 build 895,674 B sha256 `42f43402…`；file:// + 断网等价（0 网络资源）；六动作 +3 FOIL、drag clamp、pointer lock/fallback、暂停恢复、0 console error/warning |
| 2026-10-31 | Edge 156.0.4314.56 | 1280×720 | headless ANGLE/D3D11 Intel UHD：title 196.1 / play 240.2 | PASS 130 / FAIL 0 / SKIP 0 | — | 同上；headless FPS 不是 vsync 限制，教室机器实测留到 M6 |
| 2026-10-31 | Chrome 156.0.8078.48 | 1280×720 | headless ANGLE/D3D11 Intel UHD：title 115.3 / play 188.5 | PASS 232 / FAIL 0 / SKIP 0 | — | M2 build 936,797 B sha256 `211b80d1…`；13/13 节点、C1→C2→T3 解锁、Sugar Rush 120s、save/CONTINUE、DEMO 只读、pending-golden 恢复、0 console/network |
| 2026-10-31 | Edge 156.0.4314.56 | 1280×720 | headless ANGLE/D3D11 Intel UHD：title 115.2 / play 190.9 | PASS 232 / FAIL 0 / SKIP 0 | — | 同上；M2 门禁完成 |
| 2026-10-31 | Chrome 156.0.8078.48 | 1280×720 | headless ANGLE/D3D11 Intel UHD：title 83.2 / play 132.7 | PASS 280 / FAIL 0 / SKIP 0 | — | M3 build 959,069 B sha256 `623dd026…`；真实 C1→C2→C3、金券 spawn/beam/claim、结局 facts/credits/no-scroll/PLAY AGAIN、DEMO、pending-golden、M2/M1 回归；0 console/network |
| 2026-10-31 | Edge 156.0.4314.56 | 1280×720 | headless ANGLE/D3D11 Intel UHD：title 118.0 / play 192.9 | PASS 280 / FAIL 0 / SKIP 0 | — | 同上；M3 门禁完成 |
| 2026-10-31 | Chrome / Edge（v0.7.1） | 1280×720 / 1920×1080 | 浏览器运行 **HELD**（用户账号安全事件后暂停） | **未跑** | — | v0.7.1 浏览器验收尚未执行；不得预填 |
| 2026-10-31 | 静态 / Node / Python（无浏览器） | — | — | core 435/0；balance PASS；static 27/0；world Node 238/238；interaction Node 186/186 | — | 当前 build `game/the-golden-wrapper.html` 1,087,135 B / sha256 `96277dde…`；`node --check` 全绿；`check_copy` 14 节点/50×8×60/save v3/拆纸垫 12/托盘 24/cursor-control 12 guards PASS；`e2e_v07 --static-only` 27 PASS；balance normal p50 3:37/p95 3:45、slow p95 4:52、fast p50 2:51；**不是 Chrome/Edge 运行验收** |

### 11.1 当前检查点（2026-10-31，v0.7 实施中，不是最终验收）

- **M1–M3 自动验收**：见上表；M3 冻结 build 959,069 B / `623dd026…`，Chrome/Edge 各 280 PASS。
- **M4 部分证据（Chrome）**：1280×720 与 1920×1080、DPR 1/1.5/2 共 6 组合布局 **51 PASS**；重复 CONTINUE→DEMO→金券→ending、600s engine-time soak、离线 file:// **23 PASS**；`balance_sim.py --runs 300` normal p50 3:28 / p95 3:38 / max 3:41。Edge M4 未跑。
- **M4 未完成**：QA five-run 脚本仍有 1 次“crate cycle 2 pry 失败”；独立 6 连续 cycles + 3 crowbar cycles 已证明不可复现为玩法 bug，但 harness 修复未验证。**不要把它写成游戏 bug 或 M4 PASS。**
- **v0.7.1 当前集成 build**：`game/the-golden-wrapper.html` 1,087,135 B / `96277dde…`（core v3 + scene 14×10×5 + rig v0.7.1 + interaction v0.7.1 + input settle；浏览器未跑）。core 435/0、balance PASS、static 27/0、world Node 238/238、interaction Node 186/186；**Chrome/Edge 运行验收 HELD**，不得当成完成。
- **鼠标**：工程加固 + `?diag=1`；用户真实环境**未验证**；用户已明确不继续排查，代码审计确认不主动移动/夹取光标（`check_copy` 12 条 cursor-control guard PASS）。不得写“已修复”。
- **自动化**：保留旧行为/视觉/速率；不扣库存、不映射新分层；已知临时限制。
- **人工项未完成**：普通玩家真人 5 局计时、教室机器 fps；Prompt log 的 M1/M2 手工修改用户表示稍后再做。**不得代填/伪造。**

### 11.2 v0.7.1 浏览器冒烟清单（HELD；只用于用户手动）

> 不新建浏览器 profile、不登录任何账号；用平时那个 Chrome/Edge 窗口直接打开 `game/the-golden-wrapper.html`。这一步只算冒烟，不是真人 5 局/教室 fps。

1. 1280×720 与 1920×1080 各一次；确认无滚动条；F12 控制台清空后进入。
2. 标题页：F1–F5 一字不差；`PLAY / DEMO` 可用；`WASD…Right click to carry boxes` 文案。
3. PLAY → 鼠标能否看、准星是否只有一个点；走到箱堆，左键掀暴露箱（侧板应掀飞后淡出）；右键拿箱（手上 1/3；视角下方应有叠箱手模）；右键只在桌面放下；左键开箱 → 左键箱内带糖纸巧克力 → 到拆纸垫（HUD PAD n/12）→ 左键拆纸 → 裸巧克力进托盘（HUD TRAY n/24）→ 左键托盘可吃 → 右键拖托盘到压机 → FOIL +N。
4. 同时打开至少 2 个板条箱：掀开箱 A 和箱 B，侧板都飞走、都保持打开；走远再回来/按 CONTINUE 后仍保持打开；箱内箱渲染不应爆量或闪烁。
5. C1 15 块 → 科技板买 T1；Tongs 一次拿+拆、Peeler 一次一层；买 `t1-stack` 后手上 3；继续攒 156 买齐 C2 三机器；检查模式注视托盘/产线，左键夺取金券 → 结局 F1–F5/credits/PLAY AGAIN。
6. CONTINUE / DEMO 各一次（旧 v2 存档应自动迁移到 v3）；断网（file://）再开一次；1280×720 无滚动。
7. 记录实际控制台 error/warning 数、截图/录屏、每步是否通过；**不要填真人 5 局计时**。把结果发给 Lead 后再决定是否可写“Chrome/Edge 冒烟通过”。

**当前状态**：未执行（HELD）。任何自动化浏览器运行需用户明确授权；不得用新的 `--user-data-dir` 反复启动。

## 12. 版本记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v0.1 | 2026-10-31 | 初版（2D 方案） |
| v0.2 | 2026-10-31 | 改版：内联 three.js、分层架构、无按钮交互规范、3D 测试项、credits 增加引擎许可 |
| v0.3 | 2026-10-31 | 确认 3D 不可降级（分层只为做稳，不是退路）；Sugar Rush 120 秒且期间不能再吃；测试项同步 |
| v0.4 | 2026-10-31 | 实现合同：`src/` + 单文件构建、单 `<script>`、vendor 去 r158 构建 warning、唯一数值/文案来源、工具与 tag 更新 |
| v0.4.2 | 2026-10-31 | M3 检查点：记录 M4 暂停/未完成证据、五连跑待复现、人工测试与手工修改未完成；v0.7 改版入口 docs/06–07 |
| v0.5.0 | 2026-10-31 | v0.7 实施：新文件 pile.js/e2e_v07/core_test；pointer lock raw/隐藏光标/无夹取；箱堆/箱中箱/左右键/手/托盘规则；14 节点；测试项与 tag v0.7-warehouse；M4/人工项仍未完成 |
| v0.5.1 | 2026-10-31 | v0.7.1 验收修改：带糖纸+独立拆纸垫、Tongs/Peeler 合并、多开箱+实例化、侧板脚本化掀飞+持久化、盒内渲染、拿箱手模、save v3；static 27/0、core 435/0、balance PASS；浏览器验收仍 HELD |
