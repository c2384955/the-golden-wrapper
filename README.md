# The Golden Wrapper — Winter Concert AI Project

EAP AI Foundations 个人项目：用 AI 工具设计一个原创产品，为学校 Winter Concert 做宣传 / 增强。主题为 *Charlie and the Chocolate Factory*。

产品形态：**单文件浏览器增量游戏**。玩家在夜班仓库里拆木箱、拆糖纸、攒巧克力、点科技树，最后在一堆糖纸里找出金色糖券，解锁音乐会邀请函。

| 项目 | 内容 |
|---|---|
| 课程 | EAP AI Foundations |
| 作业 | Winter Concert AI Project |
| 形式 | Individual（个人独立完成） |
| 演出信息 | 12 月 11 日 · Grand Theater（学校） |
| 主题 | Charlie and the Chocolate Factory |
| 当前阶段 | 前期设计（文档 v0.1，游戏代码尚未开始） |

## 文档（先读哪个）

| 文档 | 读它来回答 |
|---|---|
| [docs/03-gdd.md](docs/03-gdd.md) | **游戏到底怎么做**：玩法、工序、界面、科技树、数值、文案（主文档） |
| [docs/01-project.md](docs/01-project.md) | 交付什么、范围、里程碑、风险、待确认信息 |
| [docs/02-standards.md](docs/02-standards.md) | 代码 / 文案 / 素材 / Prompt 记录 / Git / 测试的规矩 |

## 课程要求交付 4 项

1. **最终产品**：`game/the-golden-wrapper.html` —— 单文件、离线可玩、一局 3–5 分钟
2. **Prompt log**：至少 8 条（目标 10–12 条），含至少 3 次迭代改进
3. **Design rationale**：300–400 词英文，**本人撰写**（AI 只做结构建议与语病检查）
4. **Presentation**：3–5 分钟英文演讲 + 现场演示

## 快速开始

游戏尚未实现。设计定稿后按 [docs/03-gdd.md](docs/03-gdd.md) 实现：

```bash
# 数值平衡模拟（实现后使用）
python tools/balance_sim.py
```

成品用法：双击 `game/the-golden-wrapper.html`，用 Edge / Chrome 打开即可。不需要联网、不需要服务器、不需要安装任何东西。

## 目录结构

```text
EAP Project/
├─ README.md                    # 项目入口（本文件）
├─ Winter Concert AI Project.docx   # 课程原始作业 brief（只读参考）
├─ docs/
│  ├─ 01-project.md             # 项目文档：目标 / 范围 / 里程碑 / 风险
│  ├─ 02-standards.md           # 规范文档：代码 / 文案 / Prompt / Git / 测试
│  └─ 03-gdd.md                 # 游戏设计文档（核心）
├─ game/                        # 最终单文件游戏（后续实现）
└─ tools/                       # Python 工具（数值模拟等，仅用标准库）
```

## 环境

- Python 3.13（本机系统 `python`），项目脚本只使用标准库，不装第三方包
- Git 2.54，主分支 `main`
- 浏览器：Microsoft Edge / Google Chrome（学校电脑通常两者之一）
- 不用任何 CDN、外部字体、外部图片文件：所有资源内联，保证离线可运行

## 版权与致谢原则

- 不使用原著 / 电影中的角色形象、logo、电影字体、原版票根设计
- 只使用原创设定：巧克力工厂的夜班仓库、雪夜、金色糖纸
- 游戏内 credits 必须写明所用 AI 工具、素材来源、"未使用受版权保护角色与美术"声明
- 详细规则见 [docs/02-standards.md](docs/02-standards.md) 第 5 节

## 状态

- [x] 产品选型（Game：单场景增量游戏）
- [x] 合规性核对（3–5 分钟、3 个挑战、内容嵌入玩法）
- [x] 项目文档 / 规范文档 / GDD v0.1
- [ ] 游戏实现
- [ ] 数值校准
- [ ] Prompt log 整理
- [ ] Design rationale（本人撰写）
- [ ] 演讲排练
