<div align="center">

[English](README.md) | 简体中文

<img src="docs/images/logo.svg" width="96" height="96" alt="ocra 图标">

# ocra

**先核实，再开口的代码审查 agent。专为不可信 Pull Request 设计的开源多智能体 AI 代码审查。**

[![npm](https://img.shields.io/npm/v/@open-cr-agent/cli?label=npm)](https://www.npmjs.com/package/@open-cr-agent/cli)
[![GitHub stars](https://img.shields.io/github/stars/ocrahq/Open-CR-Agent?style=flat)](https://github.com/ocrahq/Open-CR-Agent/stargazers)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
[![Node 22.19+](https://img.shields.io/badge/node-22.19%2B-lightgrey)](#快速上手)
[![Live Demo](https://img.shields.io/badge/demo-app.ocracloud.com%2Fdemo-black)](https://app.ocracloud.com/demo)
[![CI](https://github.com/ocrahq/Open-CR-Agent/actions/workflows/ci.yml/badge.svg)](https://github.com/ocrahq/Open-CR-Agent/actions/workflows/ci.yml)

[**体验实时 Demo**](https://app.ocracloud.com/demo) · [官网](https://ocracloud.com/zh) · [中文手册](https://ocracloud.com/zh/docs) · [快速上手](#快速上手) · [使用方式](#使用方式) · [为什么选择 ocra](#为什么选择-ocra) · [工作原理](#工作原理) · [在 CI 里](#在-ci-里) · [安全模型](#安全模型) · [自托管](docs/manual/zh/cloud.mdx#自己运行服务器)

</div>

<p align="center">
  <a href="https://app.ocracloud.com/demo">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/images/finding-dark.webp">
      <img src="docs/images/finding.webp" alt="ocra 在 src/auth/session.ts 上发现的严重问题：isExpired() 把秒级时间戳和毫秒级 Date.now() 比较，并给出经核查的可提交修复。" width="100%">
    </picture>
  </a>
  <br><sub>示例运行中经核查确认的严重问题与一键修复（界面为英文，仓库名为示例数据）。<a href="https://app.ocracloud.com/demo">在浏览器中回放实时审查事件流——无需登录或 API key →</a></sub>
</p>

**ocra** 可以审查本地改动、GitHub Pull Request 和 GitLab Merge Request，专为不可信 PR（包括外部 fork）设计。只读审查员引用发现问题的确切代码，独立核查员验证证据，再由代码锚定评论并计算最终结论。支持本地 CLI（自有模型 key 或已登录的 Codex）、GitHub Actions / GitLab CI，以及[自托管 Ocra Cloud](docs/manual/zh/cloud.mdx#自己运行服务器)。

安装 Node.js 22.19+ 和 Git 后，在有未提交改动的仓库中预览审查计划（选中的文件、审查员任务和预估输入成本，不调用模型）：

```bash
npx @open-cr-agent/cli review --plan
```

> **状态：**早期 0.x 版本。CLI 参数、配置项、退出码和报告格式是[约定](docs/manual/zh/stability.mdx)，只会在预先告知后改变；提示词和审查质量仍在变动（[质量实测](docs/manual/zh/quality.mdx)）。

## 使用方式

引擎、CLI 和 GitHub Action 都不需要 ocra 账号。[Ocra Cloud](docs/manual/zh/cloud.mdx) 是可选服务，推荐通过 Docker Compose（Node + Postgres 或 SQLite）自托管，也可以先打开免登录的[实时 Demo](https://app.ocracloud.com/demo) 体验界面。

| 方式 | 适用场景 | 接入方式 |
|---|---|---|
| **CLI（`@open-cr-agent/cli`）** | 本地推送前审查、脚本集成，或接入编程 agent（`ocra mcp`、`ocra serve`） | 无需账号。使用自己的模型 key，或在本地[使用已登录的 Codex](docs/manual/zh/installation.mdx#使用-codex) |
| **GitHub Action / GitLab CI** | 在自有 CI runner 上运行审查，输出 SARIF，安全审查 fork PR | 无需账号。运行 `ocra init --github` 生成工作流，或参考 [GitLab 指南](docs/manual/zh/gitlab.mdx) |
| **[自托管 Ocra Cloud](docs/manual/zh/cloud.mdx#自己运行服务器)** *（Docker Compose）* | 在自有基础设施上使用 PR 收件箱、改动导读、一键提交修复、合并前检查、Ship 模式（Beta）、代码图影响栏与 GitHub/GitLab 自动审查 | Docker Compose（Postgres，或试用 SQLite），接入自有模型端点/key 与 SSO 或 GitHub/GitLab 登录；也可先看免登录的[实时 Demo](https://app.ocracloud.com/demo) |

此外在 [app.ocracloud.com](https://app.ocracloud.com) 也提供早期体验托管预览（自带模型 key，共享免费额度）；团队或生产使用推荐直接运行 CLI/CI 或自托管 Ocra Cloud。

## 为什么选择 ocra

- **恶意 PR 是设计的出发点。** diff、PR 描述、`AGENTS.md` 都可能出自攻击者之手。agent 只有只读工具、没有 shell；审查 PR（包括来自 fork 的 PR）时，被审代码树里的任何东西都不会运行。见[安全模型](#安全模型)。
- **评论之前先过第二遍。** 核查员丢掉被代码证伪的问题，Judge 合并重复并校准严重程度，结论由代码而不是模型算出。什么都不报也是正常结果。
- **按审查方向、也按文件分组。** 经过测试的规划器为 correctness、security、performance、docs 和 `AGENTS.md` 审查员分配隔离任务。安全和性能审查可以合并相邻分组，文档审查可以看到整个改动的上下文。
- **问题跟着代码走。** 评论由它引用的代码锚定，从不依赖模型编造的行号。只有问题所指的代码不在了才算已修复；维护者可以驳回它，PR 作者不能。
- **成本和覆盖范围可查。** 达到花费上限后不再启动审查任务，报告列出没审完的文件，下一次增量审查接着审。每次运行都会报告运行时可提供的 token 和费用。
- **可嵌入，可度量。** 带版本号的 JSON 报告（[schema](docs/schema/report.v1.json)）；[SARIF 2.1.0](docs/manual/zh/github.mdx) 可输出给代码扫描，也可从 Semgrep、CodeQL 等分析器导入；公开的 `review()` 入口；质量数字连同局限一起公开。

## 自托管控制台（Ocra Cloud）

将引擎与[自托管 Ocra Cloud](docs/manual/zh/cloud.mdx#自己运行服务器)（Docker Compose）配合使用，即可在自有基础设施上获得统一的 GitHub/GitLab PR 收件箱、改动导读、一键提交修复、合并前检查、Ship 模式（Beta）以及审查与花费历史；也可以先在浏览器中打开免登录的[实时 Demo](https://app.ocracloud.com/demo)。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/inbox-dark.webp">
    <img src="docs/images/inbox.webp" alt="Ocra Cloud PR 收件箱：按待我审查和我发起的 PR 分组，显示 ocra 结论与键盘快捷键。" width="100%">
  </picture>
  <br><sub>PR 收件箱：分组视图、ocra 结论标记与键盘导航（示例数据）</sub>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/reviews-dark.webp">
    <img src="docs/images/reviews.webp" alt="Ocra Cloud 审查历史页：展示各仓库的审查结论、按严重程度统计的问题数、token 消耗与耗时。" width="100%">
  </picture>
  <br><sub>审查与成本历史：结论分布、严重程度统计、token 消耗与耗时（示例数据）</sub>
</p>

## 工作原理

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/system-zh-dark.svg">
    <img alt="ocra CLI 运行核心审查流水线。版本控制适配器读取本地改动，或在 GitHub 和 GitLab 上读取和发布审查。direct 和 OpenCode 运行时调用模型端点，Codex 运行时使用本地已登录的 Codex CLI。ocra Cloud 是可选的。" src="docs/images/system-zh-light.svg">
  </picture>
</p>

```
 Ingest → Select → Triage → Bundle → Matrix → Execute → Anchor → Filter → Verify → Judge → [Fix] → Report
```

文件筛选、审查任务分配、行号定位和最终结论由代码决定。模型可协助给大型改动分组、调查并核查问题、去重和定级，也可在启用时提出修复建议。GitHub 和 GitLab 适配器可以发布最终报告。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/agents-zh-dark.svg">
    <img alt="审查矩阵按风险和适用范围分配只读任务。代码根据引用定位问题，核查员检查证据，裁决者去重并校准严重程度，最后由代码算出结论。" src="docs/images/agents-zh-light.svg">
  </picture>
</p>

完整设计：[架构](docs/architecture.md)和[决策记录](docs/adr/)。

## 快速上手

要求 Node.js 22.19+ 和 Git。

```bash
npm install -g @open-cr-agent/cli    # 或不安装直接运行：npx @open-cr-agent/cli review
export GEMINI_API_KEY="你的 key"     # 或 ANTHROPIC_API_KEY、OPENAI_API_KEY、OPENROUTER_API_KEY
cd your-repository
ocra init                            # 写入 .ocra/config.json，模型按这个 key 来选
ocra review                          # 未提交的改动，包括未跟踪的文件
ocra init --github                   # 还会写入 .github/workflows/ocra.yml（可安全审查 fork 的 PR）和处理 @ocra-cloud 评论的 ocra-commands.yml
```

`ocra init` 从不替换已有文件（`--force` 会），并打印后续步骤，比如 `gh secret set` 和 `gh label create ocra-review`（[ocra init](docs/manual/zh/cli.mdx#ocra-init)）。生成评论工作流需要 ocra 0.27.0 或更新版本。

本地审查没有模型 key？ocra 0.27.0 及以上可以[使用已登录的 Codex](docs/manual/zh/installation.mdx#使用-codex)。CI 仍使用基于 key 的运行时。

其他审查目标和选项：

```bash
ocra review --from main                      # 当前分支从 main 分叉以来的改动
ocra review --commit abc123                  # 单个 commit
ocra review --plan                           # 文件、分组、任务、提示词大小、输入成本；不调用模型
ocra review --plan --test-evidence           # 查看最多三条未改测试及推荐原因
ocra review --max-cost-usd 2                 # 花费上限；报告会说明哪些没审到
ocra review --format sarif --output out.sarif
ocra review --import-sarif semgrep.sarif     # 把分析器在这次改动上的结果并入审查
ocra review --sarif-evidence eslint.sarif    # 或作为证据交给审查员核实并报告确认的问题
# 或让 ocra 自己运行 Semgrep：在 .ocra/config.json 里设置 { "analyzers": { "semgrep": true } }
ocra review --pr 42 --publish                # GitHub Pull Request，以评审的形式发布
ocra review --mr 7 --publish                 # GitLab Merge Request
```

`direct` 运行时可以不装默认的可选依赖 OpenCode：安装体积从 175 MB 降到 11 MB（[安装](docs/manual/zh/installation.mdx#不装-opencode)）。更多：[快速上手](docs/manual/zh/quickstart.mdx)、[模型供应商](docs/manual/zh/providers.mdx)（包括你自己的 OpenAI 兼容端点）。

## 在 CI 里

**GitHub Pull Request**，使用 [`action.yml`](action.yml) 里的 Action：

- **聚焦的评论与导读：** 行内评论受 `minInlineSeverity` 和 `maxInlineComments` 控制（其余留在摘要中）；一条原地更新的摘要评论包含按阅读顺序分组的文件导读、复杂流程的时序图，以及用自然语言编写的合并前检查结果（`mergeChecks`）。
- **任务上下文与增量复审：** 自动把 PR 关闭的 issue 作为任务背景交给审查员（GitLab 也支持）；后续推送只复审新增改动，评论 `@ocra-cloud review` 触发完整重审。
- **讨论区回复与生成：** 有写权限的人用 `@ocra-cloud` 提问时在原讨论里回复（`ocra reply`，GitLab 也支持）；按需运行 `ocra generate tests` 或 `ocra generate docstrings` 在分支上追加一个提交（新建测试文件或插入文档注释，从不修改已有行，也从不运行仓库代码，见 [CLI](docs/manual/zh/cli.mdx#ocra-generate)）。

```yaml
# .github/workflows/ocra.yml
on:
  pull_request:
permissions:
  checks: write
  contents: read
  issues: read
  pull-requests: write
jobs:
  review:
    # 在 pull_request 下 fork 拿不到 secret；见 GitHub 指南。
    if: github.event.pull_request.head.repo.full_name == github.repository
    concurrency:
      group: ocra-${{ github.event.pull_request.number }}
      cancel-in-progress: true
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
      - uses: ocrahq/Open-CR-Agent@78f17e6ed437b52c12116cffc07d21a111e42288 # v0.29.1
        env:
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
```

把 Action 固定到提交：tag 可以被移动。输出：`verdict`、`exit-code`、`run-id`、`findings`、`report`，以及 `sarif: true` 时的 `sarif`。设了 `"runtime": "direct"` 时，`opencode: false` 跳过 OpenCode 的安装。来自 fork 的 PR 需要 [GitHub 指南](docs/manual/zh/github.mdx)里带门禁的 `pull_request_target` 配置。

v0.27.0 及以上还会发布 [`ocra review` 检查](docs/manual/zh/github.mdx#会发布什么)，显示审查进度和结论。它需要 `checks: write`，仅供参考，不会阻止合并。

**GitLab Merge Request**（GitLab.com 或自建实例），在 CI job 里运行：[GitLab 指南](docs/manual/zh/gitlab.mdx)。**其他任何 runner**：容器镜像（amd64 和 arm64，带 provenance 声明和 SBOM），见[安装](docs/manual/zh/installation.mdx#容器镜像)。

## 输出与退出码

每次运行都会在 `.ocra/sessions/` 下写入 `events.jsonl`、`report.json` 和 `trace.json`（按时间铺开的运行：阶段、任务、模型调用、每条发现的去向，不含代码）。`--format json` 打印报告；`--format sarif` 打印 SARIF 2.1.0。

| 退出码 | 含义 |
|---|---|
| `0` | 审查完成 |
| `1` | 有经核查确认的 critical 问题（结论 `significant_concerns`） |
| `2` | 用法错误，或没有任何审查任务完成 |
| `3` | 审查不完整：有文件没有被审查，或只审了一部分（任务失败、触及花费上限、审查员用完了步数） |
| `130` | 被中断 |

CI 绝不能把不完整的审查（`3`）当成通过。结论是模型给出的参考意见，可能被改动里的文字左右：不要把它当作安全门禁。

## 配置与工作流

被审查仓库里的 `.ocra/config.json`，审查 PR 时从 base 提交读取。`standard` 模型审查代码，`light` 模型做分组文件这类辅助工作，`top` 模型裁决；写成列表就是降级链（也可以用 `OCRA_MODEL_TOP`、`OCRA_MODEL_STANDARD`、`OCRA_MODEL_LIGHT`）：

```json
{
  "models": {
    "top": "google/gemini-3.1-pro-preview",
    "standard": ["google/gemini-3.5-flash", "google/gemini-flash-lite-latest"],
    "light": "google/gemini-flash-lite-latest"
  },
  "concurrency": 8,
  "taskTimeoutMinutes": 10,
  "runTimeoutMinutes": 25,
  "include": [],
  "exclude": ["legacy/**"],
  "runtime": "opencode",
  "plugins": ["@acme/ocra-plugin-rules", "./tools/ocra-plugin.mjs"],
  "pluginSettings": { "acme-rules": { "team": "payments" } }
}
```

仓库规范来自 `AGENTS.md`；按路径生效的规则来自 `.ocra/rules.json`，或用自然语言写在 `.ocra/rules.md` 里（每节适用于标题命名的路径）：

```json
{ "rules": [{ "path": "api/**", "rule": "Handlers must check tenant ownership." }] }
```

更多命令与选项：

- **配置与深度：** `extends` 通过 HTTPS 共享配置；`depth`（`--depth quick|standard|deep`）按预设调整审查员、投入度、`ultra` 和行内评论阈值（[配置](docs/manual/zh/configuration.mdx#审查深度)）；`--config <file>` 改为读取本地指定文件而非仓库配置。
- **团队经验与记忆：** `.ocra/learnings/*.md` 存放团队从以往改动中学到的条目，不经过模型按路径匹配给对应任务（[审查规则](docs/manual/zh/rules.mdx#ocralearnings)）；`ocra learn mine|feedback|import|remember` 起草条目（`check` 检查失效路径，`--propose` 开 PR/MR，Action 的 `learn` 输入可定时或在 `@ocra-cloud remember` 时运行，见 [CLI](docs/manual/zh/cli.mdx#ocra-learn)）。`ocra memory` 让已接受的问题不再报告；`ocra metrics` 汇总运行、成本和问题。
- **修复与 Ship 模式：** `fixes: true`（或 `--fixes`）在行内发布经检查的可提交修复建议（[工作原理](docs/manual/zh/how-it-works.mdx)）；`ocra fix` 为单条已报告问题生成修复（[CLI](docs/manual/zh/cli.mdx#ocra-fix)）；`ocra mend` 对已接受的问题、失败检查（`--checks`）或合并冲突（`--conflicts`）运行一轮受门禁检查的修复并生成一次非强制提交（[CLI](docs/manual/zh/cli.mdx#ocra-mend)）；`ocra ship`（Beta）审查分支、修复严重问题与警告、开草稿 PR 并逐轮修复失败检查与冲突，从不批准、合并或强制推送（[CLI](docs/manual/zh/cli.mdx#ocra-ship)）。
- **Agent、编辑器、堆叠 PR 与代码图：** `ocra mcp` 让 Claude Code、Cursor、Codex 通过 MCP 请求审查（[ocra mcp](docs/manual/zh/mcp.mdx)）；`ocra serve` 通过 HTTP 为编辑器和脚本提供审查（[ocra serve](docs/manual/zh/serve.mdx)）；`ocra stack` 管理堆叠的小 PR/MR，并在 Ocra Cloud 上按栈从底向上合并（[CLI](docs/manual/zh/cli.mdx#ocra-stack)）；`ocra graph` 按文件增量生成代码图供 `ocra review --graph` 查找调用方，`--cloud` 可复用自托管 Ocra Cloud 的代码图（[CLI](docs/manual/zh/cli.mdx#ocra-graph)）。
- **连接 Ocra Cloud：** `ocra login` / `logout` / `whoami` 连接自托管或托管的 Ocra Cloud 实例：[账户设置](docs/manual/zh/configuration.mdx#账户设置)在仓库配置之下生效（从不覆盖供应商和插件）；仅在账户开启后才上传经密钥脱敏的问题，并实时中继运行进度（[CLI](docs/manual/zh/cli.mdx#ocra-loginocra-logoutocra-whoami)）。

全部配置项：[配置](docs/manual/zh/configuration.mdx)、[审查规则](docs/manual/zh/rules.mdx)。

## 扩展 ocra

内置的部分基于任何人都能实现的同一套约定：

| 约定 | 做什么 | 内置实现 |
|---|---|---|
| `VcsAdapter` | 改动从哪里来，审查结果发到哪里 | 本地 git、GitHub、GitLab |
| `AgentRuntime` | 一个隔离的审查任务怎么运行 | OpenCode；`direct`，一个针对你声明的端点的工具循环 |
| 审查员 | 谁审什么、用哪个模型层级 | `correctness`、`security`、`performance`、`docs`、`agents-md` |
| 规则与工具 | 按路径生效的指令；agent 可调用的只读工具 | `.ocra/rules.json`、`.ocra/rules.md`；`read_file`、`read_diff`、`code_search`、`report_finding` |
| 分析器 | 来自非模型工具的问题，以 CI job 交来的 SARIF 2.1.0 日志导入（`--import-sarif`），或作为证据交给审查员核实（`--sarif-evidence`）。打开 `analyzers.semgrep` 后，ocra 自己在被审查的文件上运行 Semgrep（自带规则，不联网），结果作为证据 | 用 Semgrep 1.188 测试过 |

插件是一个带名字和生命周期钩子的模块：

```js
export default {
  name: "acme-rules",
  configure(ctx) {
    ctx.registerRules([{ path: "services/**", rule: `Owned by ${ctx.settings.team}: check idempotency keys.` }]);
  },
};
```

插件会执行代码，所以只在本地审查时加载，审查 PR 或带 `--no-repo-config` 时从不加载；Ocra Cloud 账户指定的插件只在 `ocra plugins allow <name>@<version>` 之后加载。[插件指南](docs/manual/zh/plugins.mdx)。

ocra 首先是一个库：`@open-cr-agent/core` 的 `review()` 在你自己的程序里运行同一条流水线；错误带有稳定的错误码（`OcraError`），每个包的公开 API 记录在 [`etc/`](etc/) 里（[嵌入 ocra](docs/manual/zh/embedding.mdx)）。

## 安全模型

假定被审查的代码是恶意的；ocra 就是这样假定的。

- agent 只有只读工具，没有 shell，没有网络，环境变量按白名单传入。看起来像密钥的路径和 `.git/` 在 core 里统一拒绝，对每个适配器都生效。
- 审查 PR 时，被审查代码树里的任何东西都不会运行：插件、OpenCode 配置、安装脚本、diff 驱动都不会。配置、规则和 memory 都来自 base 提交。
- 提示词里的每一段不可信字符串都有围栏；评论里的模型文本无法形成链接、@ 提及、快捷操作或命令。命令只接受有写权限的人未经编辑的评论。
- 发布使用 trusted publishing 和 SLSA provenance，Action 要求必须有；容器镜像带有来源声明。审查时不从任何 registry 拉取代码，用 `direct` 运行时只会访问你的模型端点。
- 一组对抗性黄金用例会在被审查的改动里埋入指令、链接和命令，衡量有多少能穿透。

[安全与隐私](docs/manual/zh/security.mdx)、[威胁模型](docs/manual/zh/threat-model.mdx)，私下报告漏洞见 [SECURITY.md](SECURITY.md)。

## 质量与评测

只公开实际测过的数字，并附上局限。目前：8 个黄金用例（16 个预期问题）在 Gemini 上跑了一次，10 个用例的 smoke 档在一个 OpenRouter 免费模型上跑了两次，召回率每次都是短板。在十个基准 PR 上做两次完全相同的运行，精确率相差 20 个百分点，所以在样本能判定改动好坏之前，提示词保持冻结。[质量实测](docs/manual/zh/quality.mdx)。

`ocra-eval` 回放 [AACR-Bench](https://github.com/alibaba/aacr-bench)（200 个真实 PR，1,505 条经专家核实的评论）和 ocra 自己的黄金用例，报告精确率、召回率、F1、成本和延迟；`--repeat k` 给出 95% 置信区间，`compare` 只在区间分开时才判定改动更好，`noise` 衡量配置的运行间波动（A/A 检查）。[评测指南](docs/manual/zh/evaluation.mdx)。

## 未来方向

ocra 的目标是成为其他审查 agent 赖以构建的引擎：一个共享的 `Finding` 模型、带一致性测试的稳定约定，参考审查员是它的第一个用户。

| 里程碑 | 范围 | 状态 |
|---|---|---|
| M1–M4 | 流水线、审查员、GitHub、增量复审、降级、memory | 已完成 |
| M7–M9 | 带 provenance 发布到 npm；不信任 PR 的加固；GitLab、SARIF、容器镜像、声明式供应商（0.2.0） | 已完成 |
| M5–M6 | 一个能判定改动好坏的质量数字；在不损失精确率的前提下提高召回率 | 暂停，等待模型额度 |
| M10 | 约定：Finding 规范、公开的 `review()` 入口、带一致性测试的第二个运行时、SARIF 导入 | 大部分已完成；其余暂停 |
| M14 | Ocra Cloud（[ADR-0024](docs/adr/0024-ocra-cloud.md)）：登录、自有 key 经模型网关使用、Docker Compose 自托管服务、Web 控制台与[实时 Demo](https://app.ocracloud.com/demo)、GitHub App 自动审查、账户配置（[手册](docs/manual/zh/cloud.mdx)） | 已建成并持续开发中；组织与付费方案暂缓 |
| M11–M13 | 证据（每晚的真实测试、按审查员的数字）、可运维性（组织策略、运行 id、指标）、外部使用 | 进行中：外部使用和召回率（M11、M13），`ocra init` 提供一条命令的配置；可运维性暂停 |

计划、理由和有意不做的事：[路线图](docs/roadmap.md)。

## 包

用户只需安装 `@open-cr-agent/cli`；其余的包供嵌入使用：

| 包 | 职责 |
|---|---|
| `@open-cr-agent/core` | 领域类型、流水线、`VcsAdapter` / `AgentRuntime` / 插件约定 |
| `@open-cr-agent/runtime-opencode` | 基于 OpenCode SDK 的 `AgentRuntime` |
| `@open-cr-agent/runtime-direct` | 基于声明的 OpenAI 或 Anthropic 协议端点的 `AgentRuntime` |
| `@open-cr-agent/vcs-platform` | 各平台共享的审查对话 |
| `@open-cr-agent/vcs-github` | GitHub Pull Request 的 `VcsAdapter` |
| `@open-cr-agent/vcs-gitlab` | GitLab Merge Request 的 `VcsAdapter` |
| `@open-cr-agent/vcs-local` | 本地 git 仓库的 `VcsAdapter` |
| `@open-cr-agent/code-graph` | 影响分析用的 tree-sitter 符号，按 git blob id 缓存 |
| `@open-cr-agent/cloud-contract` | 与 ocra Cloud 的通信约定 |
| `@open-cr-agent/cli` | `ocra` 命令 |
| `@open-cr-agent/eval` | 基准回放与质量指标 |

## 开发

```bash
git clone https://github.com/ocrahq/Open-CR-Agent.git
cd Open-CR-Agent && npm install && npm run build
npm link --workspace @open-cr-agent/cli   # 让 ocra 指向这个检出目录
npm run verify                            # Biome、类型检查和测试（不调用模型，不访问网络）
```

规则：[AGENTS.md](AGENTS.md)。发布：[CHANGELOG.md](CHANGELOG.md)。

## ocra 与 OpenCodeReview

ocra 建立在两份公开的设计之上：[Cloudflare 的 AI 代码审查](https://blog.cloudflare.com/ai-code-review/)（带"不该报什么"规则的专项审查员、负责裁决的协调者、风险分档、模型降级、增量复审）和阿里巴巴的 [OpenCodeReview](https://github.com/alibaba/open-code-review)（确定性的文件选择、语义分组、按文件类型的规则、事实核查过滤、按代码片段定位、覆盖清单）。两者都值得一读。与 OpenCodeReview 相比（截至 2026 年 10 月）：

- **ocra 多了什么：** 在文件分组之上再按审查方向分工，并有核查员和 Judge；针对恶意 PR 的威胁模型，包括带 secret 审查来自 fork 的 PR；复审时问题的状态跟着代码走；花费上限及其未审内容报告；可供嵌入的契约（`review()`、`VcsAdapter`、`AgentRuntime`、SARIF 输入与输出）。
- **OpenCodeReview 更合适的场景：** 它能在 Claude Code、Cursor、Codex 等编程 agent 里运行，可以直接用它们的模型而无需自己的 key；以单个二进制文件发布；支持 Gerrit 和 GitFlic CI；并经过了阿里巴巴规模的使用。ocra 的质量数字仍来自小样本。

## 贡献与安全

可以用 Star 收藏 ocra，留到下次代码审查时使用。想为团队定制审查员，可以 fork 仓库，从[插件指南](docs/manual/zh/plugins.mdx)开始。如果遇到误报或漏报，欢迎提交可复现的例子。

- [CONTRIBUTING.md](CONTRIBUTING.md)：什么贡献最有帮助、如何搭建环境，以及在有额度衡量之前哪些部分保持冻结。
- [SECURITY.md](SECURITY.md)：请私下报告漏洞，不要发公开 issue。
- [行为准则](CODE_OF_CONDUCT.md)。

## 许可证

[Apache-2.0](LICENSE)
