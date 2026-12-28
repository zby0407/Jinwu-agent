<div align="center">
  <img alt="Jinwu JW" src="webui/public/jw-logo.jpg" width="104" align="middle">
  &nbsp;&nbsp;
  <img alt="Jinwu" src=".github/assets/logo.png" width="208" align="middle">

  <h3>From a research question to verifiable research results</h3>

  <p>
    Jinwu (JW) is an end-to-end autonomous research agent.<br>
    It strings research planning, literature search, code execution, data analysis, experiment verification and report writing into one complete workflow.
  </p>

  <p>
    <a href="https://github.com/zby0407/Jinwu-agent/actions/workflows/test.yml"><img alt="Tests" src="https://github.com/zby0407/Jinwu-agent/actions/workflows/test.yml/badge.svg"></a>
    <a href="https://github.com/zby0407/Jinwu-agent/blob/main/LICENSE"><img alt="License: Apache 2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue"></a>
    <img alt="Python 3.11+" src="https://img.shields.io/badge/python-3.11%2B-blue">
  </p>

  <p>
    <a href="README.zh-CN.md">中文</a> ·
    <a href="#quick-start">Quick start</a> ·
    <a href="#core-capabilities">Core capabilities</a> ·
    <a href="docs/examples/survey-literature/README.md">Examples</a> ·
    <a href="docs/README.md">Documentation</a> ·
    <a href="CONTRIBUTING.md">Contributing</a>
  </p>
</div>

---

## Not just answering questions, but advancing research

Give Jinwu a research goal, and it decomposes the task, calls tools, runs analysis and saves the results; it keeps evidence at key steps and continuously manages hypotheses, experiments and context throughout the research.

- **Literature research**: discover, screen and read papers in a structured way, and produce a survey with citations.
- **Data analysis**: write and run code to process data, generate figures and verify results.
- **Experimental research**: manage hypotheses and experiments, record the process, review the evidence and iterate on the approach.
- **Writing**: distill the research process into reports, surveys and reproducible artifacts.

## Core capabilities

| Capability | Description |
| --- | --- |
| **End-to-end research orchestration** | Organizes the complete task around the research goal, from planning, retrieval and execution to verification, writing and delivery. |
| **Specialist sub-agents** | Coordinates specialist roles such as literature, code, data analysis, scientific hypothesis, experiment and evidence review to work together. |
| **Traceable research process** | Manages evidence and counter-evidence, keeps tool calls, task state and research results, and reduces "conclusions with no basis". |
| **Persistent memory and knowledge base** | Keeps research context across sessions and accumulates searchable, source-attributed project knowledge. |
| **Extensible skills and tools** | Install domain skills and connect MCP and third-party tools, so the agent adapts to your research workflow. |
| **Flexible model choice** | Supports Claude, GPT, Gemini, Qwen, DeepSeek, Kimi, GLM, Ollama, OpenRouter and custom compatible endpoints. |

## See how it works

The Jinwu desktop app integrates scientific research, domain skills and long-term memory into a single window. Without managing a Python or Node.js environment separately, you can start a research task directly.

<div align="center">
  <img alt="Jinwu desktop main interface" src=".github/assets/desktop-home.png" width="960">
  <p><sub>Jinwu desktop: start from a research question and let the agent plan and execute the research task</sub></p>
</div>

**[See the full example and generated results →](docs/examples/survey-literature/README.md)**

## Quick start

### Download the desktop app

No need to install Python, Node.js or other runtimes separately; choose your platform and download directly:

| Platform | Installer |
| --- | --- |
| **macOS (Apple Silicon)** | **[Download `.dmg`](https://github.com/zby0407/Jinwu-agent/releases/download/v0.3.5-desktop.1/Jinwu-0.3.5-mac-arm64.dmg)** |
| **Windows (x64)** | **[Download `.exe`](https://github.com/zby0407/Jinwu-agent/releases/download/v0.3.5-desktop.1/Jinwu-0.3.5-win-x64.exe)** |

[See release notes and SHA256 checksums →](https://github.com/zby0407/Jinwu-agent/releases/tag/v0.3.5-desktop.1)

> The current installers are not signed. On macOS, right-click the app and choose "Open" on first launch; if Windows shows a SmartScreen prompt, choose "Run anyway".

### One-line install (CLI / TUI)

macOS or Linux:

```bash
curl -LsSf https://raw.githubusercontent.com/zby0407/Jinwu-agent/main/install.sh | sh
```

Windows PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/zby0407/Jinwu-agent/main/install.ps1 | iex"
```

### Run from source

Requirements: Python 3.11+, [uv](https://docs.astral.sh/uv/); Node.js 20+ is required to build the WebUI.

```bash
git clone https://github.com/zby0407/Jinwu-agent.git
cd Jinwu-agent
uv sync
uv run jw onboard
uv run jw
```

### Choose how you work

```bash
jw                         # default TUI
jw --ui cli                # interactive CLI
jw --ui webui              # browser WebUI
jw -p "survey this area and output a survey with citations"  # one-shot task
jw --resume                # resume a session
```

The default config is stored in `~/.config/jw/config.yaml`, and runtime data is stored in `~/.jw/`. You can also refer to [`.env.example`](.env.example) to provide model keys through environment variables.

### Codex runtime isolation

The default WebUI runtime uses a Codex app-server managed by JW. Its `CODEX_HOME` defaults to `~/.config/jw/codex_runtime/codex-home`; it does not read the personal `~/.codex/config.toml`, `auth.json`, or session databases. During upgrade, only Codex rollout files created by JW are copied into the isolated home; the personal Codex directory is not modified.

JW bootstraps the current Codex runtime to `~/.config/jw/codex_runtime/bin/codex` so it does not depend on the personal Codex installation path. To use a modified or self-built Codex, replace that file and its sibling binaries, or set `JW_CODEX_BINARY=/path/to/codex`. `JW_CODEX_HOME=/path/to/home` can override the isolated state directory. JW records the binary mtime/size and restarts the app-server after rebuilding the same path. Note that upstream Codex still scans `$HOME/.agents/skills` as a user skill root; removing that implicit root completely requires a patched Codex binary.

JW specialists no longer execute through the legacy LangGraph wrapper. At startup JW generates Codex-native custom agents (`codex-home/agents/*.toml`) from `jw/subagents/**/*.yaml` and registers them explicitly with `agents.<name>.config_file`; the parent uses native `spawn_agent(agent_type=...)`. Role instructions, skill enablement/disablement, and shell disabling for restricted specialists are carried by Codex custom-agent configuration. Specialist capabilities are invoked through `jw_specialist_tool_call`, and the MCP bridge rejects tools outside the YAML tool bundle server-side. Codex lifecycle hooks inject the task workspace, memory, and stage-aware Wiki context at session, prompt, and subagent start. `PreToolUse` binds workspace/agent provenance, blocks out-of-contract tools, rewrites native spawn input, and injects deterministic research orchestration; `PostToolUse` returns the next research routing state and timeout status to the parent; `SubagentStop` checkpoints native producer output into the review store and launches memory workers; `Stop` launches the turn memory worker and background Wiki growth. Data dispatch uses the legacy supervisor deterministic data-context preflight, Evidence first attempts a persisted deterministic preflight verdict, and final release uses `jw_research_release_prepare` / `jw_research_release_get_accepted` through the same review gate. Literature tools run with task binding. Curated solar data can either be acquired by the parent through `jw_data_acquire_solar` using the orchestrator path, or by `solar-data` through the native acquisition tools under strict project isolation, URL whitelists, and byte/request budgets. For `solar-planner` and `solar-hypothesis`, `model_call_limit` is enforced by watching child-rollout `token_usage_record` entries and interrupting the child at the boundary. This adapter-level enforcement is best-effort: it cannot preempt a racing next model call as an upstream `before_model` hook could. Strict preemptive enforcement requires a Codex upstream patch with per-agent model-call-limit support.

## Three research modes

| Mode | When to use |
| --- | --- |
| `fast_answer` | Answer factual questions quickly; handle lightweight tasks. |
| `verified_analysis` | Tasks that require tool execution, data analysis and result verification. |
| `full_research` | Complete research tasks that require planning, retrieval, experiments, evidence review and writing. |

## Docker

```bash
cp .env.example .env
# Configure at least one model provider's API key in .env
docker compose build
docker compose run --rm jw
```

## Documentation and examples

- [Local subscription sessions](docs/guides/local-subscriptions.md) · Kimi Code, GitHub Copilot, Claude Code, Qwen Code, Grok Build and OpenCode Go
- **[Documentation hub](docs/README.md)**: examples, deployment options and usage guides
- **[Full literature review example](docs/examples/survey-literature/README.md)**: a Chinese-English survey from a topic to 68 papers in 10 sections
- **[Project layout and data locations](docs/PROJECT_LAYOUT.md)**: source code, workspace and runtime artifacts
- **[WebUI guide](webui/README.md)**: features of the browser interface and how to develop it

## Contributing

Issues, pull requests, and new research skills or usage examples are welcome. Please read the [contributing guide](CONTRIBUTING.md) before you start.

```bash
# Backend checks
uv run ruff check --select F .
uv run ruff format --check jw tests
uv run pytest

# WebUI development
cd webui
npm install
npm run dev
```

## License

Jinwu's original code is licensed under the [Apache License 2.0](LICENSE). The project includes or adapts part of the code from other open-source projects; see [NOTICE](NOTICE) and the [third-party dependency license list](THIRD_PARTY_LICENSES.md) for copyright attribution and licenses.
