<div align="center">
  <img alt="金乌 JW" src="webui/public/jw-logo.jpg" width="104" align="middle">
  &nbsp;&nbsp;
  <img alt="金乌" src=".github/assets/logo.png" width="208" align="middle">

  <h3>从一个研究问题，到可验证的研究成果</h3>

  <p>
    金乌（JW）是一个端到端自主科研智能体。<br>
    将研究规划、文献检索、代码执行、数据分析、实验验证与报告写作串成一条完整工作流。
  </p>

  <p>
    <a href="https://github.com/zby0407/Jinwu-agent/actions/workflows/test.yml"><img alt="Tests" src="https://github.com/zby0407/Jinwu-agent/actions/workflows/test.yml/badge.svg"></a>
    <a href="https://github.com/zby0407/Jinwu-agent/blob/main/LICENSE"><img alt="License: Apache 2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue"></a>
    <img alt="Python 3.11+" src="https://img.shields.io/badge/python-3.11%2B-blue">
  </p>

  <p>
    <a href="README.md">English</a> ·
    <a href="#快速开始">快速开始</a> ·
    <a href="#核心能力">核心能力</a> ·
    <a href="docs/examples/survey-literature/README.md">示例</a> ·
    <a href="docs/README.md">文档</a> ·
    <a href="CONTRIBUTING.md">参与贡献</a>
  </p>
</div>

---

## 不只是回答问题，而是推进研究

给金乌一个研究目标，它会拆解任务、调用工具、执行分析并保存成果；在关键步骤保留证据，在研究过程中持续管理假设、实验和上下文。

- **文献调研**：发现、筛选并结构化阅读论文，生成带引用的综述。
- **数据分析**：编写并运行代码，处理数据、生成图表、验证结果。
- **实验研究**：管理假设与实验，记录过程，审查证据并迭代方案。
- **成果写作**：将研究过程沉淀为报告、综述和可复现的工作产物。

## 核心能力

| 能力 | 说明 |
| --- | --- |
| **端到端科研编排** | 从规划、检索和执行，到验证、写作与交付，围绕研究目标组织完整任务。 |
| **专业子智能体** | 调度文献、代码、数据分析、科学假设、实验与证据审查等专业角色协同工作。 |
| **可追溯的研究过程** | 管理证据与反证，保留工具调用、任务状态和研究成果，减少“只给结论、不知依据”。 |
| **持久记忆与知识库** | 跨会话保留研究上下文，积累可检索、有来源的项目知识。 |
| **可扩展技能与工具** | 安装领域技能，接入 MCP 与第三方工具，让智能体适配你的研究流程。 |
| **灵活的模型选择** | 支持 Claude、GPT、Gemini、Qwen、DeepSeek、Kimi、GLM、Ollama、OpenRouter 及自定义兼容端点。 |

## 看看它如何工作

金乌桌面端将科学研究、领域技能与长期记忆整合在同一窗口中，无需单独管理 Python 或 Node.js 环境，即可直接发起研究任务。

<div align="center">
  <img alt="金乌桌面端主界面" src=".github/assets/desktop-home.png" width="960">
  <p><sub>金乌桌面端：从研究问题开始，让智能体规划并执行科研任务</sub></p>
</div>

**[查看完整示例与生成结果 →](docs/examples/survey-literature/README.md)**

## 快速开始

### 下载桌面版

无需单独安装 Python、Node.js 或其他运行环境，选择你的平台直接下载：

| 平台 | 安装包 |
| --- | --- |
| **macOS（Apple Silicon）** | **[下载 `.dmg`](https://github.com/zby0407/Jinwu-agent/releases/download/v0.3.5-desktop.1/Jinwu-0.3.5-mac-arm64.dmg)** |
| **Windows（x64）** | **[下载 `.exe`](https://github.com/zby0407/Jinwu-agent/releases/download/v0.3.5-desktop.1/Jinwu-0.3.5-win-x64.exe)** |

[查看发布说明与 SHA256 校验和 →](https://github.com/zby0407/Jinwu-agent/releases/tag/v0.3.5-desktop.1)

> 当前安装包尚未签名。macOS 首次打开请右键应用并选择「打开」；Windows 显示 SmartScreen 提示时，请选择「仍要运行」。

### 一行命令安装（CLI / TUI）

macOS 或 Linux：

```bash
curl -LsSf https://raw.githubusercontent.com/zby0407/Jinwu-agent/main/install.sh | sh
```

Windows PowerShell：

```powershell
powershell -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/zby0407/Jinwu-agent/main/install.ps1 | iex"
```

### 从源码运行

环境要求：Python 3.11+、[uv](https://docs.astral.sh/uv/)；构建 WebUI 需要 Node.js 20+。

```bash
git clone https://github.com/zby0407/Jinwu-agent.git
cd Jinwu-agent
uv sync
uv run jw onboard
uv run jw
```

### 选择你的工作方式

```bash
jw                         # 默认 TUI
jw --ui cli                # 交互式 CLI
jw --ui webui              # 浏览器 WebUI
jw -p "调研这个方向并输出带引用的综述"  # 单次任务
jw --resume                # 恢复会话
```

默认配置保存在 `~/.config/jw/config.yaml`，运行数据保存在 `~/.jw/`。也可以参考 [`.env.example`](.env.example)，通过环境变量提供模型密钥。

### 在课题会话中邀请专家

在课题主页或会话输入框键入 `@`，可选择 `@规划`、`@文献`、`@数据`、`@假设`、`@实验`、`@独审` 或 `@Excelidraw`。例如，发送「@数据 检查训练集和测试集是否重叠，@独审 核对划分依据」。专家按点名顺序接力，展开会话中的专家卡片即可查看过程和结果。下一条消息可以直接继续提问。

在项目里试试「@Excelidraw 沿我圈出的步骤画出实验改动，把结果放到各自的分支旁」。它会在当前项目的 Excalidraw 白板上续画。也可以先圈选多处写批注，选好后一起发给会话。只有人发起批注，专家可在已派发的讨论下回复。

同一轮重复点名只邀请一次，专家之间最多自动交接 4 次。严谨模式会统一安排独审。点名沿用原有的联网和操作权限。会话里的 `@` 菜单也可引用文件，同名文件请从文件列表选择，例如 `@"数据"`。

### Codex runtime 隔离

默认 WebUI 运行时使用 JW 管理的独立 Codex app-server。它的 `CODEX_HOME` 默认是 `~/.config/jw/codex_runtime/codex-home`，不读取个人 `~/.codex/config.toml`、`auth.json` 或会话数据库；升级时只会把 JW 创建过的 Codex rollout 文件复制进独立 home，个人 Codex 目录不会被修改。

JW 会把当前 Codex runtime bootstrap 到 `~/.config/jw/codex_runtime/bin/codex`，避免依赖个人 Codex 的安装位置。如需使用自行修改或编译的 Codex，可直接替换该文件及其 sibling binaries，或通过 `JW_CODEX_BINARY=/path/to/codex` 指定二进制。`JW_CODEX_HOME=/path/to/home` 可进一步覆盖独立状态目录。JW 会记录二进制的 mtime/size，在同一个路径重新编译后会自动重启 app-server。注意：上游 Codex 目前仍会扫描 `$HOME/.agents/skills` 作为用户技能目录，彻底移除这个隐式根需要修改 Codex 源码或使用补丁后的 binary。

金乌 specialist 不再通过 legacy LangGraph 子图包装执行。启动时 JW 会从 `jw/subagents/**/*.yaml` 生成 Codex native custom agents（`codex-home/agents/*.toml`），并用 `agents.<name>.config_file` 显式注册；父 Agent 通过 native `spawn_agent(agent_type=...)` 调用。角色 system prompt、技能启用/禁用和受限 specialist 的 shell 禁用由 Codex custom agent 配置承载；金乌专业工具通过 `jw_specialist_tool_call` 调用，MCP bridge 会按 YAML tool bundle 在服务端拒绝越权工具。Codex lifecycle hooks 会在会话、用户请求和子 Agent 启动时注入任务工作区、记忆与 stage-aware Wiki 上下文；`PreToolUse` 会绑定 workspace/agent provenance、拦截 closed-contract specialist 的越权工具、重写 native spawn 输入并注入 deterministic research orchestration；`PostToolUse` 会把下一步 research routing 和 timeout 状态送回父 Agent；`SubagentStop` 会把 native producer 的最终输出 checkpoint 到 review store，并启动记忆整理 worker；`Stop` 会启动 turn memory worker 和后台 Wiki growth。数据阶段使用 legacy supervisor 的 deterministic data-context preflight，Evidence 阶段先尝试 persisted deterministic preflight verdict，final release 通过 `jw_research_release_prepare` / `jw_research_release_get_accepted` 走同一个 review gate。文献工具携带任务绑定运行；curated solar 数据既可由父 Agent 用 `jw_data_acquire_solar` 按 orchestrator 路径补采，也可由 `solar-data` 在严格项目隔离、URL 白名单和字节/请求预算内使用原生 acquisition 工具。`solar-planner` / `solar-hypothesis` 的 `model_call_limit` 由 runtime 监视 child rollout 的 `token_usage_record` 并 interrupt 超限线程；这是适配层的 best-effort 边界控制，不能像上游 `before_model` hook 那样 preempt 正在竞速中的下一次模型调用。若要求严格 preemptive enforcement，需要给 Codex upstream 增加 per-agent model-call-limit hook。

## 三种研究模式

| 模式 | 适用场景 |
| --- | --- |
| `fast_answer` | 快速回答事实性问题，处理轻量任务。 |
| `verified_analysis` | 需要工具执行、数据分析和结果核验的任务。 |
| `full_research` | 需要规划、检索、实验、证据审查与成果写作的完整研究任务。 |

## Docker

```bash
cp .env.example .env
# 在 .env 中至少配置一个模型供应商的 API Key
docker compose build
docker compose run --rm jw
```

## 文档与示例

- **[文档中心](docs/README.md)**：示例、部署方案与使用指南
- **[文献综述完整示例](docs/examples/survey-literature/README.md)**：从主题到 68 篇论文、10 个章节的中英文综述
- **[项目目录与数据位置](docs/PROJECT_LAYOUT.md)**：源码、工作区与运行产物说明
- **[WebUI 说明](webui/README.md)**：浏览器界面的功能与开发方式

## 参与贡献

欢迎提交 Issue、Pull Request，或贡献新的科研技能与使用示例。开始之前请阅读[贡献指南](CONTRIBUTING.md)。

```bash
# 后端检查
uv run ruff check --select F .
uv run ruff format --check jw tests
uv run pytest

# WebUI 开发
cd webui
npm install
npm run dev
```

## License

金乌原创代码采用 [Apache License 2.0](LICENSE)。项目包含或改编了其他开源项目的部分代码，相关版权归属与许可证见 [NOTICE](NOTICE) 和[第三方依赖许可证清单](THIRD_PARTY_LICENSES.md)。
