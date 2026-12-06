# 规范文档 — 写作 / 代码 / 交互 / 素材 / Prompt / Git / 测试

版本 v0.7.8 · 2026-11-30 · 状态：木条板墙 / 钢构 H 架长桌 / 同源手机触屏分支完成；代码/静态门禁全绿；已保存检查点 `v0.7.8-checkpoint`（非 release/acceptance）；Chrome/Edge 运行验收与手机真机验收 HELD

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
game/the-golden-wrapper.html          # 桌面运行时文件（构建产物，含内联 three.js）
game/the-golden-wrapper-mobile.html   # 手机触屏分支（同源构建，不含桌面输入层）
src/shell.html                        # 桌面开发期 HTML/CSS 骨架
src/shell-mobile.html                 # 手机开发期 HTML/CSS 骨架（安全区/控件/旋转提示/全屏）
src/copy.json                         # 桌面所有游戏内文案
src/copy-mobile.json                  # 手机覆盖文案（触屏提示；深合并，桌面不受影响）
src/tuning.json                       # 所有玩法数值（唯一事实来源）
src/tuning-mobile.json                # 仅触屏表现参数（deadzone/look；不改玩法）
src/boot.js                           # 启动、菜单/存档、主循环、性能治理；MOBILE 分支
src/core/*.js                         # 规则层：state/golden/automation/economy/challenges/save/select
src/world/*.js                        # 表现层：scene/magic/pile/interaction/drag/board/hud/fx/materials
src/input/input.js                    # 桌面指针锁定/raw/键盘/降级转向（手机构建不包含）
src/input/touch.js                    # 手机触控输入层（pointer/touch only；手机构建专用）
tools/vendor_three.py                 # 下载/校验/清理 three.min.js 并写入 .tmp
tools/build_game.py                   # 合并 src + three → 两个 build（--mobile 选手机）
tools/balance_sim.py                  # 数值模拟（仅标准库）
tools/core_test.py                    # core 纯规则测试（Python 入口 + 本机 Node）
tools/check_copy.py                   # 检查事实/文案/版权/外部资源/单脚本/体积；--mobile
tools/e2e_test.py                     # M1–M3 历史浏览器验收（保留，不改）
tools/e2e_v07.py                      # v0.7 浏览器验收 + 双产物 static-only
tools/mobile_input_test.js            # 手机触控 Node+DOM stub harness（无浏览器）
tools/mobile_test.py                  # 运行触控 harness + touch.js 静态检查
tools/scene_probe.py                  # 无浏览器场景/建模 QA（v0.7.8 28 groups）
tools/soft_render.py                  # 软件审查渲染（结构证据，不是浏览器验收）
docs/0N-*.md                          # 文档（22 为当前合同）
```

- 文件名全小写 + 连字符，只用 ASCII；不建空文件夹。
- 桌面文件名 `the-golden-wrapper.html` **冻结**；手机文件名 `the-golden-wrapper-mobile.html` **冻结**。
- `src/` 是开发源码，不是运行时依赖；每个最终产品各是一个 HTML、一个内联 `<script>`。
- 手机版**不打包** `src/input/input.js`；桌面版**不打包** `src/input/touch.js`；两者共用 core/world/boot。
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
src/core/   规则层：state / golden / automation / economy / challenges / save / select。禁止 import three.js，禁止直接操作 DOM。
src/world/  表现层：scene / magic / pile / interaction / drag / board / hud / fx。只读 core 的状态，不写规则。
src/input/  桌面：指针锁定、键盘、降级转向；手机：touch.js 触屏（不含桌面输入层）。
src/boot.js 启动、菜单、存档、主循环、WebGL 检测、性能治理、MOBILE 分支。
```

理由：规则层可独立测试、渲染层可并行开发、出问题能快速定位。**3D 是硬性要求，不存在降级到 2D 的方案**；分层是为了把 3D 做稳，不是退路。**core 里出现 `THREE.` 或 `document.` 视为违规。**

### 4.3 3D 与交互实现规则

- 碰撞：只用矩形边界夹取 + AABB 推出，**不写重力、不做跳跃**；箱堆每个非空板条箱一个 AABB，空箱移除碰撞。
- 指针锁定：必须在用户点击后调用 `requestPointerLock()`；单一锁定元素 `#game-canvas`；优先 `unadjustedMovement:true`，失败回退普通；锁定后 400ms 内忽略 movement，再用 settle 安静守卫 + 启动视角预算 + 尖峰/小噪声过滤；**不 warp/夹取/模拟光标**；锁定时用 CSS 隐藏光标；瞬态失败显示 CLICK TO LOOK 并重试，只有真实失败才进入键盘转向（`Q/E` 转、`R/F` 抬低头）。
- **手机版输入（v0.7.8）**：手机构建不打包 `src/input/input.js`，只用 `src/input/touch.js` 的 Pointer Events（`pointerType==="touch"`）；禁止键盘/鼠标/pointer-lock 监听与 API；坐标用 `event.x/event.y`，不用 `clientX/clientY/pageX/offsetX`。左下摇杆移动（死区 0.15/回中），右侧滑动看视角，WORK/USE 分别映射 `onPrimary*`/`onSecondary*`；暂停/失焦/旋转用 `interruptHolds()` 恢复托盘/取消长按。桌面键鼠体验不变。
- 全局阻止右键菜单（`contextmenu.preventDefault()`）。
- 拖动：只拖托盘；位置夹在桌面矩形内（短传送带已删除，不再有带区），受交互距离限制；拖到桌面松手提交位置；瞄铁窗松手触发一次性倾倒并把视觉回拖动前桌位；空托盘不结算；可覆盖空箱位，不能压关闭箱/活动堆/出桌；**巧克力/箱子不用拖拽，只用右键拿起/放下**。
- 长按左键：手上有带纸巧克力时，瞄桌箱→倒箱优先；其他目标→700ms 读条（准星圆环）拆整叠；松开/失焦/暂停/物品变化取消；短按不执行其他动作。桌面关闭箱倒箱统一改为左键长按 700ms + 1.4s；右键改为拿回桌面关闭箱。
- 射线检测：每 2 帧一次，鼠标转动 >0.005 rad 或左右键按下强制重算；命中目标缓存；对可交互层（暴露板条箱 / 开箱内箱 / 桌面箱 / 桌面堆 / 托盘 / 东墙铁窗 / 桌 / 科技板 / 金券 / 探测器）检测；开箱内箱/桌面箱/桌面堆使用不可见放大的拾取代理；开箱内箱稳定 `crateIndex*8+boxIndex`，物理 8 槽用 `rig.isCrateBoxPresent(crate,box)` 判定；新完整开箱框架下**关闭 through-shell lookahead**（`ctx.shellLookahead:false`），不得穿过实体壳取箱。
- 渲染：像素比 `min(devicePixelRatio, 1.5)`；低于 30fps 时自动降到 1.0。
- 禁止：实时阴影、后处理、PBR 材质、骨骼动画、物理引擎、多场景加载。
- **自定义几何 winding**：所有 `BufferGeometry` 手写三角形必须与传入法线同向（CCW 从法线方向看），`side` 默认 FrontSide；禁止用 DoubleSide 掩盖反向 winding。QA 断言三角形叉积·法线 > 0。
- 可见实例：50 箱 1 InstancedMesh + 1 角木/压条 + 1 label；≤50 开壳 + 前板/盖/前板标签 InstancedMesh（cap 12/8/12）；≤400 箱内箱（稳定 ID，容量 400）；桌面堆 wrapped/bare 两个 ≤780；托盘 72；手 wrapped/bare 两个 ≤6；箱内 60（仅倒箱/自动拆时）；隐藏 24,000 只存数据；空箱/空堆淡出。可见巧克力总上限 **870**。
- 探测器：桌上固定 prop；**空手右键拿起**（相机右下、复用同一 group、不复制模型）；手持时再右键任意位置收起；手持时右键其它目标先收起；暂停/失焦/CONTINUE 自动回桌；不写存档、不占手容量。HUD 常显 `DETECTOR · 箭头 · NEAR/FAR`，不给精确 xyz。
- 几何与材质复用：同类物体共享 `BufferGeometry` / `Material`；圆形/方形粒子用对象池。
- **建模表现层（v0.7.8）**：墙面 `wallPlanks` 竖向木板纹理（2 m/tile，0.20 m 板宽）+ 1 个 `roomTimber` InstancedMesh（17 柱/4 梁/6 踢脚，woodDark）；桌面底座复用 1 个 `tableSteel` InstancedMesh（38 实例，steel）。不新增 collider/light/interactable；桌面尺寸/topY/碰撞/槽位/托盘不变；木构允许梁搭钢柱、踢脚过钢柱背，但木柱必须避开钢柱。
- 自动化：真实扣除箱堆/箱/堆/托盘库存；同一时间 1 箱；三阶段（搬箱/拆糖/送窗口）；阶段 2+3 并行；玩家可抢；金券箱暂停；按块事务；视觉只用魔法/浮空/光轨/粒子，**不新增机械臂/机器人/传送带机械模型**；**不得出现“虚拟库存/按秒产 FOIL”的假自动化**。
- 纹理只用 Canvas 2D 程序生成（标签、科技板、事实板、窗外层、窗口黑渐变），不引入图片文件；窗景用 3D 低多边形 + 雾 + 视差，不用后处理。
- 计时：`requestAnimationFrame` + `dt`（上限 100ms）；不用 `setInterval`。
- 文本更新：HUD 只在值变化时改 `textContent`。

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
| 巧克力箱 | chocolate box | 箱中箱；UI 可用 box；完整体 0.572×0.378×0.222（含盖） |
| 巧克力 | chocolate | 单块；拆开 +1 FOIL，送窗口再 +1（基础 2/块） |
| 托盘 | tray | 科技解锁；容量 72（6×4×3）；右键拿手上，松在铁窗一次性倾倒；裸糖自动进托盘 |
| 传送带窗口 | conveyor window / east iron window | 东墙回收铁窗；短传送带已删除；不是第二扇观景窗 |
| 糖纸（货币） | foil | 唯一货币，HUD 大写 `FOIL` |
| 金色糖纸 | golden wrapper | 通关目标，全小写 w |
| 金券 | golden wrapper / ticket | 玩法上称 golden wrapper |
| 科技板 | tech board / schematic | 墙上那块 |
| 自动化 | automation / the line | 3 个自动节点；不写 machines |
| 探测器 | foil detector | 桌上黄铜表盘；C2 后 80 FOIL；空手右键拿手上、再右键放回 |
| 手上堆叠 | Stack I/II/III | 容量 2/4/6（箱子与巧克力共享） |
| 准星 | crosshair | 单点 + 临时读条圆环 |
| 拖动 | drag | 仅托盘；巧克力/箱子用右键拾取/放下 |
| 长按拆糖/倒箱 | hold to unwrap / hold to pour | 700ms 读条；倒箱另有 1.4s 动画 |
| 检查模式 | inspection mode | 金券阶段（新设计用探测器，不再按概率） |
| Sugar Rush | Sugar Rush | 120 秒；free-taste 可刷新 |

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

**保护分数：设计与技术 15；v0.7.8 lower-bound balance：normal p50 4:25、fast 3:32，band 在模型内 PASS；真人未测，不伪造 PASS。**

每次改动至少跑 A 组；提交前 A + B + C 全跑。

v0.7.8 命令行门禁（无浏览器）：

```text
python tools/build_game.py
python tools/build_game.py --mobile
python tools/check_copy.py
python tools/check_copy.py --mobile
python tools/core_test.py / select_test.py / automation_test.py / interaction_test.py
python tools/scene_probe.py
python tools/e2e_v07.py --static-only            # 默认 desktop + mobile
python tools/mobile_test.py                      # touch harness + touch.js scan
python tools/balance_sim.py --runs 1000
python tools/soft_render.py --all                # 结构证据，不是视觉验收
```

### A. 基础功能

- [ ] Edge/Chrome 双击打开能玩，控制台无 error/warning
- [ ] 指针锁定成功在 `#game-canvas`；raw/普通模式；锁定时光标隐藏；失败时键盘转向可用
- [ ] WASD 不穿墙、不穿桌、不穿箱堆、无跳跃
- [ ] 箱堆：50 箱、暴露规则、空箱淡出/移除碰撞与 raycast；18 初始暴露
- [ ] 左键：无撬棍 4 下/有撬棍 1 下掀板、吃、买、夺金券；手上有带纸巧克力时长按 700ms 拆整叠；瞄桌箱时长按 700ms 倒箱（带纸手也优先倒箱）
- [ ] 右键：拿箱/放箱、关闭桌箱拿回手上、拿/放巧克力整叠、裸巧克力送铁窗、按住托盘拿手上（铁窗/桌面松开）、空手右键拿起探测器/再右键放回
- [ ] 手容量 1/2/4/6（箱子/巧克力共享）、桌面 5 固定堆 + 8 散堆、托盘 **72**、多开板条箱
- [ ] 真实 2×2×2：crate 1.20×0.82×0.50，8 个全尺寸箱，正面 4 + 顶视 4；开箱完整框架、前板/盖实体在堆脚、无缺面/穿透
- [ ] 裸糖自动进托盘（拆糖/裸堆拿起/补买托盘）；托盘满/未解锁留手；托盘→手→窗口仍可用
- [ ] 金券明亮金色（emissive 为 Color、无 NaN）；手持探测器表盘指针/HUD 实时指向
- [ ] 2 FOIL/块：拆 1 + 送 1；double 手动拆 2；free-taste +0.5；Sugar Rush 120 秒
- [ ] 科技板 11 节点可买、买不起/前置未满足有反馈；C2 最低 156（3 个自动节点）
- [ ] 三个挑战可完成，挑战 2 为 3 个自动化节点；探测器/最后一箱两条 C3 路线；金券可被准星命中并夺取
- [ ] 结局页 4 条事实 + 指路句 + credits 完整
- [ ] CONTINUE / DEMO 都能载入，且互不覆盖；v1–v5 存档可迁移到 v6

### B. 规格与演示

- [ ] 断网完整玩一局
- [ ] 1280×720 无滚动条；1920×1080 正常
- [ ] Chrome 与 Edge 各玩 1 局
- [ ] 连续 5 局记录通关时间：目标 normal p50 **4:00–6:00**、p95 ≤6:30；slow p95 ≤7:30；fast p50 ≥3:30；真人 5 局未做，不声称
- [ ] 教室机器实测：能进游戏、fps ≥ 30（**本轮未做，不声称**）
- [ ] 截图 / 60 秒录屏备份已准备

### C. 3D 专项

- [ ] 视角上下限正常（±80°），不翻转
- [ ] 摄像机高度固定，无抖动/无穿地
- [ ] 一个北墙主窗 + 一个东墙铁窗回收窗口（不是第二扇观景窗）；窗外 3D 近/中/远景 + 雾/视差/雪，无后处理；窗口外无巷道/室外模型
- [ ] 准星单点；长按拆糖/倒箱时外圈圆环从 0 到 360°
- [ ] 箱堆/箱/巧克力/桌面堆/箱内 60 可见实例上限（≤**870**）；无 24,000 个 mesh
- [ ] 拖动时准星射线与托盘位置一致（无偏移）；巧克力不拖拽；托盘倾倒回原位
- [ ] 快速转视角时射线命中正确；开箱内箱/桌面箱/桌面堆放大代理；开壳/桌面/关闭箱遮挡正确；探测器可命中；**新完整开箱框架下不穿过实体壳取箱**
- [ ] 自动线三阶段视觉连续、玩家可抢、金券暂停/慢动作不缩放输入/存档/计时
- [ ] 低帧率下降级策略生效（像素比降低）
- [ ] 鼠标：单次请求、raw/灵敏度、首尖峰过滤、暂停恢复；**用户环境未验证**
- [ ] **v0.7.8 建模**：四面墙无砖纹、竖向木板连续；木柱/顶圈梁/踢脚不穿窗/科技板/portal/门/告示板；桌下 6 腿/围裙/上下横撑/斜撑/底脚可读；桌面/碰撞/槽位/托盘不变

### D. 手机版触屏（v0.7.8，真机 HELD）

- [ ] 横屏进入；竖屏显示 ROTATE YOUR PHONE 并暂停，转回横屏点按恢复
- [ ] 左下摇杆移动、松手回中；右侧滑动看视角；控件不遮挡准星/提示
- [ ] WORK 点按=掀板/买科技/吃糖/提前结算；按住=倒箱/拆整叠，松手取消；WORK 环进度可见
- [ ] USE 点按=拿/放箱/裸糖/探测器/桌面动作；按住 + 另一拇指滑动=托盘搬运，松手在铁窗/桌面放下；暂停/失焦恢复托盘
- [ ] 暂停按钮/暂停覆盖层恢复；标题/暂停页全屏；失败静默；安全区无遮挡
- [ ] console 无 error/warning；断网可玩；记录 fps；**不把 Node harness 写成真机通过**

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
- 里程碑打 tag：`v0.3-prep`（设计文档）、`v0.4-vertical-slice`、`v0.5-tech-tree`、`v0.6-inspection`、`v0.7.1-checkpoint`、`v0.7.3-checkpoint`、`v0.7.5-checkpoint`、`v0.7.6-checkpoint`、`v0.7.7-checkpoint`（已有）。`v0.7.7-checkpoint` 是阶段性检查点，**不是** release/acceptance tag；release tag 仍等用户手动/授权浏览器验收后再决定。
- 不重写历史；旧 tag 保留；未通过浏览器验收前不把任何检查点当最终验收。
- 仓库在 OneDrive 同步目录：大改前先 commit。

---

## 10. 提交前评分自检清单

| 评分项 | 自检问题 | ✓ |
|---|---|---|
| 主题与创意 20 | 有原创的"巧克力工厂夜班"设定吗？有没有角色/logo/电影元素？winter 氛围（雪、暖灯、金色）看得到吗？ | |
| 内容准确 15 | 4 条事实 + 1 条指路句都在？一字不差？英文无语病？ | |
| AI 过程 20 | Prompt log ≥ 8 条？≥ 3 条迭代（R1–R3）？≥ 2 处手工修改记录？ | |
| 设计技术 15 | normal p50 4–6 分钟（或如实记录未达成）？无 bug？3 个挑战可见？credits（含 three.js 许可）完整？ | |
| 设计说明 20 | 300–400 词？6 个要求点逐条覆盖？≥ 5 个课程词汇？本人写的？ | |
| 演讲 10 | 3–5 分钟？演示不超时？能回答"AI 哪里错、你怎么改"？ | |

> rationale 的 6 个要求点：① 受众 ② 设计选择 ③ 主题如何体现 ④ AI 做得好的地方 ⑤ AI 做得不好的地方 ⑥ 我手工改了什么。

---

## 11. 测试记录（当前）

| 日期 | 环境 | 结果 | 备注 |
|---|---|---|---|
| 2026-12-05 | 浏览器无关（双 build（含 12-05 修复后复跑）/check_copy/core/select/automation/interaction/scene_probe/e2e static both/mobile harness） | check_copy 桌面+手机 **OK**；core **685/0（28）**；select **163/0（9）**；automation **369/0（13）**；interaction **335/335（25/25）**；scene_probe **1037/1037（28/28）**；e2e static 桌面 **54/0/0** + 手机 **21/0/0**；mobile harness **400/400**；balance 1000×3 **band PASS（下界）**：normal 4:25/4:26、slow 5:52、fast 3:32、100%、全清 3.06–3.10 h | 桌面 **1,554,809 B / 27,527 lines / sha256 `a021150b…`**；手机 **1,583,111 B / 28,352 lines / sha256 `41861796…`**；v0.7.8；`node --check`/`py_compile` 干净；**不是 Chrome/Edge 或真机验收** |
| 2026-11-01 | 浏览器无关（v0.7.7） | check_copy **OK**；core **685/0（28 groups）**；select **163/0（9 groups）**；automation **369/0（13 groups）**；interaction **335/335（25/25 groups）**；scene_probe **837/837（26/26 groups）**；static **51/0/0**；balance 1000×3 **band PASS（下界）**：normal 4:25.2/4:26.6、slow 5:50.0/5:52.2、fast 3:32.0/3:32.9、100% 完成；全清 3.06–3.10 h | build **1,533,285 B / 26,833 lines / sha256 `373fd0851b1592f66e968bece048e291fc39347288c2cee14d0dfe32d75c8b21`**；历史记录 |
| 2026-11-01 | 浏览器无关（v0.7.6） | check_copy **OK**；core **655/0（27 groups）**；select **163/0（9 groups）**；automation **339/0（13 groups）**；interaction **300/300（25/25 groups）**；scene_probe **728/728（26/26 groups）**；static **49/0/0**；balance 1000×3 **band PASS（下界）**：normal 4:24.5/4:25.9、slow 5:50.3/5:52.5、fast 3:30.7/3:31.6、100% 完成；全清 2.90–2.94 h | build **1,502,397 B / 25,910 lines / sha256 `2f32f94c15da33ddc6aef7d4e01909b005a3328dde4bc9b2b3101fca756a9dfc`**；历史记录 |
| 2026-11-01 | 浏览器无关（v0.7.5） | check_copy **OK**；core **634/0**；select **134/0**；automation **339/0**；interaction **186/186（23/23 groups）**；scene_probe **469/469（21/21 groups）**；static **45/0/0**；balance **band FAIL**：normal 3:46.1、fast 3:03.0 | build **1,446,840 B / `13f538cc…`**；历史记录 |
| 2026-11-01 | 浏览器无关（v0.7.4） | check_copy **OK**；core **634/0**；select **134/0**；automation **339/0**；interaction **132/132（17/17 groups）**；scene_probe **232/232（17/17 groups）**；static **37/0/0** | build **1,396,815 B / sha256 `d48e52b9…`**；历史记录 |
| 2026-10-31 | 浏览器无关（旧 v0.7.3） | core 523/0；select 113/0；interaction 69/69；static 32/0/0；balance PASS（normal 5:15.6） | build **1,234,597 B / `bf41db00…`**；历史 |
| HELD | Chrome/Edge 运行（桌面） | 未跑 | 用户手动或明确授权后进行；1280×720/1920×1080、console、断网、FPS、C1–C3、v0.7.8 墙/桌建模、v0.7.7 自动线倒箱/堆上拆糖、金券面前查看/临时结算由用户验证 |
| HELD | 手机真机（触屏） | 未跑 | 用户手动打开手机 build；横屏/竖屏旋转、摇杆/滑动/WORK/USE 长按、托盘搬运、探测器、暂停/全屏、安全区、fps、console、断网；Node harness 不是真机验收 |
| 历史 | M1–M3 Chrome/Edge、v0.7.1/v0.7.2 静态/Node | 归档 | 见 [docs/13-history.md](13-history.md) §4 |

### 11.1 当前检查点补充（v0.7.8）

- **代码/静态完成**：v0.7.8 门禁结果见上表；浏览器/手机真机验收仍 HELD，人工项未做。
- **建模**：墙面 `wallPlanks` 竖向木板 + `roomTimber` 27 实例（17 柱/4 梁/6 踢脚，1 draw call/324 tris）；桌面 `tableSteel` 38 实例（3 组 H 架/6 腿 + 围裙/横撑/斜撑/底脚，1 draw call/324 tris）；桌面尺寸/topY/碰撞/槽位/托盘不变。
- **手机版**：`the-golden-wrapper-mobile.html` 同源构建、内容相同；不含 `input/input.js`，触屏 `touch.js`；WORK/USE 点按/长按、摇杆/滑动、暂停/全屏/横屏；save v6/key 不变。
- **预算**：两个 build 各自 5,000,000 B（不压缩/不 gzip）；桌面 1,554,809 B、手机 1,583,111 B。
- **平衡**：下界模型 band PASS（normal 4:25、fast 3:32）；**不是真人 5 局证据**；未改冻结成本。
- **浏览器/真机 HELD**：不启动/新建浏览器 profile、不连接真机自动化；`v0.7.8-checkpoint` 只是检查点，不是 release/acceptance。
- **人工项未完成**：真人 5 局、教室 fps、M4、M1/M2 手工修改；不得代填/伪造。
- **soft_render**：只作结构证据；用户已确认其颜色/纹理观感与真实游戏不一致，不得当作视觉验收。

### 11.2 v0.7.8 桌面冒烟清单（HELD；只用于用户手动/授权）

> 不新建浏览器 profile、不登录任何账号；用平时那个 Chrome/Edge 窗口直接打开 `game/the-golden-wrapper.html`。只算冒烟，不是真人 5 局/教室 fps。

1. 1280×720 与 1920×1080 各一次；无滚动条；F12 控制台清空后进入；file:// 断网可玩。
2. 标题页：F1–F5 一字不差；controls 与 v0.7.7 键鼠文案一致；PLAY/DEMO 可用。
3. 布局：7.4 m 桌；东墙铁窗；板条箱 1.20×0.82×0.50、堆高约 3.31 m；主窗/门/板位置正确；**四面墙为连续竖向木板、无砖纹；木柱/顶梁/踢脚不穿窗/科技板/portal/门/告示板**。
4. 桌下：6 腿、3 组 H 架、长围裙、上下横撑、12 斜撑、6 底脚可读；桌面/槽位/托盘/碰撞与 v0.7.7 一致；**桌面仍是唯一桌类拾取体，底座不挡准星交互**。
5. PLAY：WASD 不穿墙/桌/箱堆；18 暴露；无撬棍 4 下/有撬棍 1 下；开箱完整框架/8 全尺寸箱无缺面；托盘 72；裸糖自动进托盘。
6. 倒箱/拆糖/自动线/金券面前查看/结算按 v0.7.7 清单逐项验证（不再重复列）。
7. 桌面**不得出现触屏控件**；console error/warning、fps、断网、CONTINUE/DEMO 各一次；记录截图/录屏。
8. **不要填真人 5 局/教室 fps**；结果发给 Lead 后再决定是否更新“浏览器冒烟通过”与检查点措辞。

### 11.3 v0.7.8 手机真机冒烟清单（HELD；只用于用户手动）

> 用手机浏览器直接打开 `game/the-golden-wrapper-mobile.html`；不连接真机自动化、不新建 profile。Node harness 只证明输入语义，不证明真机布局/手势/性能。

1. 横屏进入；竖屏显示 `ROTATE YOUR PHONE` 并暂停；转回横屏点按暂停覆盖层恢复。
2. 摇杆移动/回中；右侧滑动看视角；控件不遮挡准星/提示/关键 HUD；安全区无遮挡。
3. WORK 点按/按住：掀板、买科技、吃糖、倒箱、拆整叠、提前结算；长按环进度可见；松手取消。
4. USE 点按/按住：拿/放箱、裸糖、探测器拿起/收起、桌面动作；按住 + 另一拇指滑动搬运托盘，松手在铁窗/桌面放下；暂停/失焦恢复托盘。
5. 暂停按钮/暂停覆盖层恢复；标题/暂停页全屏（失败静默）；console error/warning；断网可玩；记录 fps。
6. **不得写“手机真机验收通过”**，直到用户明确确认。

**当前状态**：未执行（HELD）。任何自动化浏览器/真机运行需用户明确授权；不得用新的 `--user-data-dir` 反复启动。


## 12. 版本记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v0.7.8 | 2026-11-30 | 墙面统一木条板墙 + 明露木柱/顶圈梁/踢脚线（去砖纹）；桌面钢构 3 组 H 架/6 腿 + 围裙/横撑/斜撑/底脚；新增同源手机触屏 build（摇杆/滑动/WORK/USE/长按/暂停/全屏/横屏，禁键鼠）；桌面 1,554,809 B / `a021150b…`、手机 1,583,111 B / `41861796…`；core 685/0、select 163/0、automation 369/0、interaction 335/335、scene_probe 1037/1037（28）、e2e static 54+21、mobile harness 400/400、balance 下界 PASS；检查点 `v0.7.8-checkpoint`；浏览器/真机 HELD |
| v0.7.8 | 2026-12-05 | 验收后修复：墙 map `RepeatWrapping`（空白墙面）；手机底部控件 dvh/边距、document 级坐标兜底、blur 防误暂停；build 重新冻结；scene_probe 1037/1037；仍 HELD |
| v0.7.7 | 2026-11-01 | 自动线阶段 2 改为“隐身玩家”：真实倒箱成堆（手动倒箱动画）→ 从堆上逐块拆（autoUnwrapStackPiece/拆糖动画），不再开箱展示箱内 60 块未拆封巧克力；金券保持遇金暂停/手动拆，拆出后放到相机面前查看（goldenViewMs=1500）→ 金光一闪 → 结算；不再桌面安全点/准星夺取；build 1,533,285 B / `373fd085…`；core 685/0、select 163/0、automation 369/0、interaction 335/335、scene_probe 837/837、static 51/0/0；balance 下界 PASS；检查点 `v0.7.7-checkpoint`；浏览器 HELD |
| v0.7.6 | 2026-11-01 | 真实 2×2×2（crate 1.20×0.82×0.50 / 8 全尺寸箱 / 完整开箱框架 + 前板顶盖实体）；winding 反向根因修复（418 三角形）；托盘 72（6×4×3）；裸糖自动进托盘；手持探测器（右键拿起/再右键收起/HUD 指针）；金券 emissive NaN 修复 + 提亮 + 细亮边；build 1,502,397 B / `2f32f94c…`；core 655/0、select 163/0、automation 339/0、interaction 300/300、scene_probe 728/728、static 49/0/0；balance 下界 PASS；检查点 `v0.7.6-checkpoint`；浏览器 HELD |
| v0.7.5 | 2026-11-01 | 视觉/交互相位：删短传送带，东墙铁窗本体直选；右键托盘拿在手上/铁窗或桌面释放；8 箱可见；开顶巧克力箱；金券箱外安全位；魔法光点+巧克力/箱模型载体，无魔法手；穿模清理；build 1,446,840 B / `13f538cc…`；浏览器无关门禁全绿；保存检查点 `v0.7.5-checkpoint`；浏览器 HELD |
| v0.7.4 | 2026-11-01 | 2 FOIL/块；11 节点（3 自动 + double/free-taste + detector）；真实库存魔法自动线；save v6；探测器/最后一箱 C3；7.4 m 桌 + 短传送带窗口 + 托盘倾倒回位；手/壳/label/巧克力箱/空箱/倒箱操作修复；build 1,396,815 B / `d48e52b9…`；浏览器无关门禁全绿；balance lower-bound normal 3:46/fast 3:03（band 未达成）；浏览器 HELD，不 tag |
| v0.7.3 | 2026-10-31 | 右→左桌面流程、东墙传送带回收舱门、单托盘科技解锁/任意拖拽/自动放置、右键拿放+长按拆整叠、桌面/托盘堆叠、撬棍 1/4 下、选中代理、14 节点/C2 156、save v5；浏览器验收 HELD；3–5 分钟目标未达成（用户知情接受） |

> v0.1–v0.7.2 的版本记录、旧验收、检查点与历史浏览器记录见 [docs/13-history.md](13-history.md)。
