"""Configuration management for JW.

Handles loading, saving, and merging configuration from multiple sources
with the following priority (highest to lowest):
    CLI arguments > Environment variables > Config file > Defaults
"""

from __future__ import annotations

import hashlib
import logging
import os
import tempfile
from dataclasses import asdict, dataclass, fields
from dataclasses import field as dataclass_field
from enum import StrEnum
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal, get_type_hints

import yaml
from dotenv import find_dotenv, load_dotenv

# Tools that run shell commands and need manual HITL approval (subject to
# shell_allow_list). Single source of truth for every interrupt consumer
# (stream/display.py, channels/consumer.py) — keep aligned with the agent's
# `interrupt_on` set in agent.py.
HITL_SHELL_TOOLS = ("execute", "run_in_background")


class MemoryObservationTarget(StrEnum):
    """Runtime locations that can receive `record_observation`."""

    AGENT = "agent"
    TURN_WORKER = "turn_worker"
    SUBAGENT_WORKER = "subagent_worker"


class MemoryObservationWriter(StrEnum):
    """Configured observation-writing policy."""

    OFF = "off"
    AGENT = "agent"
    WORKER = "worker"
    ALL = "all"

    def enables(self, target: MemoryObservationTarget) -> bool:
        match self:
            case MemoryObservationWriter.OFF:
                return False
            case MemoryObservationWriter.AGENT:
                return target == MemoryObservationTarget.AGENT
            case MemoryObservationWriter.WORKER:
                return target in (
                    MemoryObservationTarget.TURN_WORKER,
                    MemoryObservationTarget.SUBAGENT_WORKER,
                )
            case MemoryObservationWriter.ALL:
                return target in (
                    MemoryObservationTarget.AGENT,
                    MemoryObservationTarget.TURN_WORKER,
                    MemoryObservationTarget.SUBAGENT_WORKER,
                )


class MemorySkillSynthesisMode(StrEnum):
    """Configured AutoSkills approval behavior."""

    REVIEW = "review"
    AUTO = "auto"


class MemorySkillSynthesisCadence(StrEnum):
    """Preset cadence for the built-in AutoSkills schedule."""

    NIGHTLY = "nightly"
    WEEKLY = "weekly"
    MONTHLY = "monthly"


DEFAULT_MEMORY_OBSERVATION_WRITER = MemoryObservationWriter.ALL
DEFAULT_MEMORY_SKILL_SYNTHESIS_MODE = MemorySkillSynthesisMode.REVIEW
DEFAULT_MEMORY_SKILL_SYNTHESIS_CADENCE = MemorySkillSynthesisCadence.WEEKLY
DEFAULT_AGENT_MODEL_CALL_LIMIT = 64
DEFAULT_AGENT_TOOL_CALL_LIMIT = 48
DEFAULT_SUBAGENT_MODEL_CALL_LIMIT = 24
DEFAULT_SUBAGENT_MODEL_CALL_HARD_LIMIT = 0
DEFAULT_SUBAGENT_TOOL_CALL_LIMIT = 48
DEFAULT_MEMORY_SKILL_SYNTHESIS_TIME = "03:00"


def _normalize_hhmm(value: Any) -> str | None:
    parts = str(value).strip().split(":")
    if len(parts) != 2:
        return None
    hour, minute = parts
    if not (hour.isdecimal() and minute.isdecimal()):
        return None
    try:
        hour_int = int(hour)
        minute_int = int(minute)
    except ValueError:
        return None
    if not (0 <= hour_int <= 23 and 0 <= minute_int <= 59):
        return None
    return f"{hour_int:02d}:{minute_int:02d}"


# =============================================================================
# Configuration paths
# =============================================================================


def get_config_dir() -> Path:
    """Get the configuration directory path.

    Uses XDG_CONFIG_HOME if set, otherwise ~/.config/jw/
    """
    xdg_config = os.environ.get("XDG_CONFIG_HOME")
    if xdg_config:
        return Path(xdg_config) / "jw"
    return Path.home() / ".config" / "jw"


def get_config_path() -> Path:
    """Get the path to the configuration file."""
    return get_config_dir() / "config.yaml"


# =============================================================================
# Configuration dataclass
# =============================================================================


@dataclass
class JWConfig:
    """JW configuration settings.

    Attributes:
        anthropic_api_key: Anthropic API key for Claude models.
        openai_api_key: OpenAI API key for GPT models.
        nvidia_api_key: NVIDIA API key for NVIDIA models.
        google_api_key: Google API key for Gemini models.
        tavily_api_key: Tavily API key for web search.
        provider: Default LLM provider ('anthropic', 'openai', 'google-genai', or 'nvidia').
        model: Default model name (short name or full ID).
        auxiliary_provider: Provider for auxiliary_model (empty = use main provider).
        auxiliary_model: Model for memory workers + tool selector + scheduler (empty = use main model).
        dashscope_base_url: Optional OpenAI-compatible DashScope endpoint override.
        default_mode: Default workspace mode ('daemon' or 'run').
        default_workdir: Default workspace directory (empty = use current working directory).
        show_thinking: Whether to show thinking panels in CLI.
    """

    # API Keys
    anthropic_api_key: str = ""
    anthropic_base_url: str = ""
    anthropic_auth_mode: str = "api_key"  # "api_key" | "oauth"
    openai_api_key: str = ""
    openai_auth_mode: str = "api_key"  # "api_key" | "oauth"
    nvidia_api_key: str = ""
    google_api_key: str = ""
    minimax_api_key: str = ""
    minimax_base_url: str = ""
    siliconflow_api_key: str = ""
    openrouter_api_key: str = ""
    deepseek_api_key: str = ""
    zhipu_api_key: str = ""
    volcengine_api_key: str = ""
    dashscope_api_key: str = ""
    dashscope_base_url: str = ""
    dashscope_proxy_mode: Literal["env", "direct"] = "env"
    moonshot_api_key: str = ""
    kimi_api_key: str = ""
    custom_openai_api_key: str = ""
    custom_openai_base_url: str = ""
    custom_openai_name: str = ""
    custom_openai_model: str = ""
    custom_openai_accounts: dict[str, dict[str, str]] = dataclass_field(
        default_factory=dict, repr=False
    )
    custom_openai_revision: str = ""
    custom_anthropic_api_key: str = ""
    custom_anthropic_base_url: str = ""
    ollama_base_url: str = ""
    tavily_api_key: str = ""

    # Literature source credentials. These are resolved by
    # ``jw.literature_credentials`` with environment variables taking
    # precedence, so an operator can keep keys in either place.
    openalex_api_key: str = ""
    openalex_mailto: str = ""
    crossref_mailto: str = ""
    unpaywall_email: str = ""
    ads_api_token: str = ""
    semantic_scholar_api_key: str = ""
    core_api_key: str = ""

    # PDF table recognition fallback for image-only pages. Local text-layer
    # extraction always runs first; these credentials are only used when a
    # page has no readable text and the caller allows network access.
    pdf_cloud_provider: str = ""  # "baidu" or "generic"; empty = infer
    baidu_ocr_api_key: str = ""
    baidu_ocr_secret_key: str = ""
    pdf_cloud_endpoint: str = ""
    pdf_cloud_api_key: str = ""

    # Cloud chart reading for pages whose figure is an image. Opt-in, needs an
    # endpoint that accepts an image + prompt and answers with a table.
    figure_cloud_provider: str = ""  # "generic"; empty = infer from endpoint
    figure_cloud_endpoint: str = ""
    figure_cloud_api_key: str = ""
    figure_cloud_model: str = ""

    # Multi-source data discovery (scientific-data workflow). Provider names
    # are comma-separated; endpoints are overridable for mirrors and tests.
    data_providers: str = ""
    zenodo_endpoint: str = ""
    dataverse_endpoint: str = ""
    openalex_endpoint: str = ""

    # LLM Settings
    # JW is a Qwen-first research agent. Other models remain selectable for
    # diagnostics, but fresh installations start on the production family.
    provider: str = "dashscope"
    model: str = "qwen3.7-plus"
    model_fallbacks: str = ""  # "model:provider,model:provider" fallback chain
    # Optional auxiliary model for background/helper LLM calls (memory workers +
    # tool selector). Empty = fall back to the main model/provider.
    auxiliary_provider: str = ""  # empty = use main provider
    auxiliary_model: str = ""  # empty = use main model
    # Optional per-agent model overrides for async sub-agents, keyed by the
    # sub-agent name (its ``graph_id``, e.g. "solar-planner"). Format mirrors
    # ``model_fallbacks``: "solar-planner:qwen3.7-max,solar-data:qwen-plus".
    # Agents not listed here fall back to the global ``model``/``provider``,
    # so an empty value reproduces the single-model behaviour exactly.
    agent_model_overrides: str = ""

    # Async Sub-agent Settings
    # When True (default), the jw CLI auto-starts a langgraph dev subprocess
    # so any sub-agent flagged ``async: true`` in subagents/<name>.yaml runs
    # non-blocking via AsyncSubAgent. Currently affects writing-agent and
    # data-analysis-agent. Adds ~10-15s to CLI startup (langgraph dev cold
    # start, mostly MCP server spawn time).
    #
    # Set False to run fully in-process — saves the startup cost in scenarios
    # where async isn't useful: short scripted jw runs (CI / one-shot
    # ``-p "..."``), low-RAM environments, or workflows that only need the
    # synchronous sub-agents (planner / research / code / debug).
    enable_async_subagents: bool = True

    # Port for the auto-started langgraph dev subprocess. 6174 is Kaprekar's
    # constant — a memorable JW-themed default that avoids collisions
    # with common dev ports (3000/5000/8000/8080) and the langgraph CLI default
    # 2024. Override if it conflicts with another local service.
    langgraph_dev_port: int = 6174

    # Port for the WebUI front-end (Next.js server from @jw/webui),
    # used only when ui_backend == "webui". 4716 is 6174 reversed — a memorable
    # pairing with the langgraph dev port that it connects to. The backend keeps
    # its own port (langgraph_dev_port); this is just the browser server.
    webui_port: int = 4716

    # --- Scheduled tasks (cron) ---
    # Master switch for scheduled tasks (/schedule, NL tools, scheduler context). Defaults
    # True so the feature is available out-of-the-box; set False to disable.
    enable_scheduler: bool = True
    # Default IANA timezone for cron schedules created without an explicit tz.
    # Empty string => the host's local IANA zone (resolved via tzlocal), falling
    # back to UTC if it can't be determined; set e.g. "Europe/London" to pin one.
    scheduler_default_timezone: str = ""

    # Whether langgraph dev persists its runtime state to .langgraph_api/ next
    # to the subprocess cwd. True (default) keeps async-task, scheduler, and
    # Store API state across subprocess restarts — useful for future
    # cross-session async, cron, and Store features. Set False to suppress
    # writes (workspace stays cleaner; state is in-memory only and lost on
    # CLI exit).
    langgraph_dev_file_persistence: bool = True

    # Concurrency: how many runs each langgraph dev worker processes in parallel.
    # 10 is the langgraph dev recommended default and works well on a typical
    # dev machine. Lower it (e.g., 4) on memory-constrained or low-core
    # machines if multiple async sub-agents in flight cause noticeable
    # slowdown.
    langgraph_dev_jobs_per_worker: int = 10

    # Max LangGraph super-steps (LLM call / tool call / sub-agent delegation
    # each count as 1) before raising GraphRecursionError. Resets on every
    # ``agent.invoke()`` — i.e., this is per-turn, NOT per-conversation. For
    # long conversations previously relied on checkpoint persistence and
    # context editing.
    #
    # 1,000,000 is "effectively unlimited" — typical research turns use
    # 200-1000 steps; reaching 1M would cost ~$10K in tokens, by which point
    # rate limits, context overflow, or API quota errors would trip first.
    # Lower (e.g., 5000) if you want a tighter safety net against runaway loops.
    recursion_limit: int = 1_000_000

    # Stateful call budgets from LangChain's open-source limit middleware.
    # These are per uninterrupted graph run; HITL resumes start a fresh run
    # budget. The tool limit blocks further execution and gives the model a
    # chance to report partial findings, while the slightly larger model limit
    # guarantees termination if it keeps trying. Set either value to 0 to
    # disable that limit.
    agent_model_call_limit: int = DEFAULT_AGENT_MODEL_CALL_LIMIT
    agent_tool_call_limit: int = DEFAULT_AGENT_TOOL_CALL_LIMIT
    subagent_model_call_limit: int = DEFAULT_SUBAGENT_MODEL_CALL_LIMIT
    # Optional operator ceiling for per-specialist YAML overrides. Zero keeps
    # the historical unlimited-ceiling behavior while the ordinary subagent
    # model limit remains the default for specialists without an override.
    subagent_model_call_hard_limit: int = DEFAULT_SUBAGENT_MODEL_CALL_HARD_LIMIT
    subagent_tool_call_limit: int = DEFAULT_SUBAGENT_TOOL_CALL_LIMIT

    # Memory Settings
    # Profile memory injects and maintains `/memories/profile/...` files.
    memory_profile_enabled: bool = True
    # Observation memory indexes `/memories/observations/...` and adds
    # observation-read guidance/context. Writes require this switch plus an
    # allowed `memory_observation_writer` role below.
    memory_observations_enabled: bool = True
    # Which observation-writing path receives the `record_observation` tool:
    # "off" disables writes; "agent" means live agents; "worker" means
    # post-run memory workers; "all" means live agents and post-run memory
    # workers.
    memory_observation_writer: MemoryObservationWriter = (
        DEFAULT_MEMORY_OBSERVATION_WRITER
    )
    # Post-turn and post-subagent memory workers. Disable for no-background-memory
    # controls while still allowing live agents to read configured memory.
    memory_workers_enabled: bool = True
    # Slow JWMemory maintenance that periodically scans observation clusters
    # and drafts reusable skills.
    memory_skill_synthesis_enabled: bool = True
    memory_skill_synthesis_mode: MemorySkillSynthesisMode = (
        DEFAULT_MEMORY_SKILL_SYNTHESIS_MODE
    )
    memory_skill_synthesis_cadence: MemorySkillSynthesisCadence = (
        DEFAULT_MEMORY_SKILL_SYNTHESIS_CADENCE
    )
    memory_skill_synthesis_time: str = DEFAULT_MEMORY_SKILL_SYNTHESIS_TIME

    # Workspace Settings
    default_mode: Literal["daemon", "run"] = "daemon"
    default_workdir: str = ""

    # UI Settings
    show_thinking: bool = True
    # "webui" launches the browser front-end (@jw/webui via npx) +
    # a deploy-style langgraph server instead of the in-terminal CLI/TUI.
    ui_backend: Literal["cli", "tui", "webui"] = "tui"

    # Agent engine selection
    agent_engine: Literal["langgraph", "pi"] = "langgraph"

    # pi Agent settings (used when agent_engine == "pi")
    pi_provider: str = ""  # e.g. "dashscope"; empty = fall back to provider
    pi_model: str = ""  # e.g. "qwen-plus"; empty = fall back to model
    pi_session_dir: str = ""  # empty = use <DATA_DIR>/pi-sessions
    pi_args: str = ""  # extra CLI args, space-separated
    pi_idle_timeout_seconds: int = 600  # stop pi after this many seconds of inactivity
    pi_max_lifetime_seconds: int = 3600  # hard cap on pi process lifetime
    pi_max_processes: int = 5  # max concurrent pi RPC processes

    log_level: str = "warning"
    reasoning_effort: str = "high"
    # Anthropic prompt caching for OpenRouter anthropic/* models. Opt out if
    # cache-write costs outweigh the benefit for a workflow.
    openrouter_anthropic_prompt_cache: bool = True

    # Channel Settings
    channel_enabled: str = ""  # "imessage" | "telegram" | "discord" | "slack" | "wechat" | "dingtalk" | "feishu" | "email" | "qq" | "signal" | "" (comma-separated for multiple)
    channel_send_thinking: bool = True  # forward thinking to any channel
    channel_debug_tracing: bool = False  # emit extra inbound diagnostics at DEBUG
    require_mention: str = "group"  # "always" | "group" | "off"
    text_chunk_limit: int = 0  # 0 = use capability default
    allowed_channels: str = ""  # comma-separated channel IDs, empty = allow all

    # iMessage Settings
    imessage_enabled: bool = False  # legacy compat
    imessage_allowed_senders: str = ""

    # Telegram Settings
    telegram_bot_token: str = ""
    telegram_allowed_senders: str = ""
    telegram_proxy: str = ""

    # Discord Settings
    discord_bot_token: str = ""
    discord_allowed_senders: str = ""
    discord_allowed_channels: str = ""
    discord_proxy: str = ""

    # Slack Settings
    slack_bot_token: str = ""
    slack_app_token: str = ""
    slack_allowed_senders: str = ""
    slack_allowed_channels: str = ""
    slack_proxy: str = ""

    # Feishu Settings
    feishu_app_id: str = ""
    feishu_app_secret: str = ""
    feishu_verification_token: str = ""
    feishu_encrypt_key: str = ""
    feishu_webhook_port: int = 9000
    feishu_allowed_senders: str = ""
    feishu_domain: str = "https://open.feishu.cn"
    feishu_proxy: str = ""
    feishu_subscription_mode: str = "webhook"  # "webhook" | "websocket"

    # WeChat Settings
    wechat_backend: str = "wecom"
    wechat_webhook_port: int = 9001
    wechat_allowed_senders: str = ""
    wechat_proxy: str = ""
    wechat_wecom_corp_id: str = ""
    wechat_wecom_agent_id: str = ""
    wechat_wecom_secret: str = ""
    wechat_wecom_token: str = ""
    wechat_wecom_encoding_aes_key: str = ""
    wechat_mp_app_id: str = ""
    wechat_mp_app_secret: str = ""
    wechat_mp_token: str = ""
    wechat_mp_encoding_aes_key: str = ""
    # Personal WeChat (iLink Bot) — credentials obtained via QR-code login.
    # Run: python -m jw.channels.wechat.serve --qr-login
    wechat_personal_account_id: str = ""
    wechat_personal_token: str = ""
    wechat_personal_base_url: str = ""
    wechat_personal_cdn_base_url: str = ""
    wechat_personal_dm_policy: str = "open"
    wechat_personal_group_policy: str = "disabled"
    wechat_personal_group_allowed: str = ""

    # DingTalk Settings
    dingtalk_client_id: str = ""
    dingtalk_client_secret: str = ""
    dingtalk_allowed_senders: str = ""
    dingtalk_proxy: str = ""

    # Email Settings
    email_imap_host: str = ""
    email_imap_port: int = 993
    email_imap_username: str = ""
    email_imap_password: str = ""
    email_imap_mailbox: str = "INBOX"
    email_imap_use_ssl: bool = True
    email_smtp_host: str = ""
    email_smtp_port: int = 587
    email_smtp_username: str = ""
    email_smtp_password: str = ""
    email_smtp_use_tls: bool = True
    email_from_address: str = ""
    email_poll_interval: int = 30
    email_mark_seen: bool = True
    email_max_body_chars: int = 12000
    email_subject_prefix: str = "Re: "
    email_allowed_senders: str = ""

    # QQ Settings
    qq_app_id: str = ""
    qq_app_secret: str = ""
    qq_allowed_senders: str = ""

    # Signal Settings
    signal_phone_number: str = ""
    signal_cli_path: str = "signal-cli"
    signal_config_dir: str = ""
    signal_allowed_senders: str = ""
    signal_rpc_port: int = 7583

    # Shared webhook port (0 = disabled)
    shared_webhook_port: int = 9000

    # HITL (Human-in-the-Loop) Settings
    auto_approve: bool = False  # Auto-approve all tool executions without prompting
    auto_mode: bool = False  # Run unattended: imply auto_approve and disable ask_user
    shell_allow_list: str = ""  # Comma-separated shell command prefixes to auto-approve

    # Dangerous mode: real-filesystem access (no workspace confinement). The agent
    # operates on real absolute paths anywhere on disk; the privileged-command
    # blocklist (sudo/chmod/dd/...) still applies. Implies auto_approve.
    dangerous_mode: bool = False

    # Agent features
    enable_ask_user: bool = True  # Enable ask_user tool for agent-initiated questions

    # CodeInterpreterMiddleware (PTC — Parallel Tool Calls) tuning
    # The PTC allowlist itself is hardcoded in
    # ``jw/middleware/code_interpreter.py`` as a load-bearing safety
    # decision (excludes ``execute`` so PTC can't bypass HITL approval,
    # excludes ``write_file``/``edit_file`` because batched writes have no
    # benefit). Only the resource budget knobs are user-tunable.
    code_interpreter_timeout: float = 60.0  # seconds per JS eval
    code_interpreter_max_result_chars: int = 10000  # truncate large JSON results

    # Default per-command timeout (seconds) for the sandbox `execute` tool.
    # Only the default — the agent can still override per command up to the
    # deepagents max_execute_timeout cap (3600s).
    sandbox_execute_timeout: int = 300

    # DM access control policy
    dm_policy: str = "allowlist"

    # OpenAI API mode - "" = auto, "true" = force Responses, "false" = force Completions
    use_responses_api: str = ""

    # ccproxy
    ccproxy_port: int = 8000

    # STT (Speech-to-Text) Settings
    stt_enabled: bool = False
    stt_language: str = "auto"  # "auto" | "zh" | "en"
    stt_model: str = ""  # override model id; empty = auto-select by language
    stt_device: str = "cpu"  # "cpu" | "cuda"
    stt_compute_type: str = "int8"  # "int8" | "float16" | "float32"

    def __post_init__(self) -> None:
        # A non-positive or non-int sandbox_execute_timeout (e.g. a hand-edited
        # config file value — load_config does not coerce file values — or a
        # 0/negative env value) would raise inside CustomSandboxBackend.__init__
        # and crash agent/CLI startup. Fall back to the default instead, matching
        # how malformed env values already degrade to defaults.
        t = self.sandbox_execute_timeout
        if not isinstance(t, int) or isinstance(t, bool) or t <= 0:
            logging.getLogger(__name__).warning(
                "Invalid sandbox_execute_timeout %r; falling back to 300.", t
            )
            self.sandbox_execute_timeout = 300

        # Dangerous mode implies auto_approve regardless of source (CLI, env,
        # config file). Mirrors how auto_mode implies auto_approve — done here so
        # the coupling holds even when dangerous_mode is set via `config set`.
        if self.dangerous_mode:
            self.auto_approve = True

        _normalize_str_enum_fields(self)

        synthesis_time = _normalize_hhmm(self.memory_skill_synthesis_time)
        if synthesis_time is None:
            logging.getLogger(__name__).warning(
                "Invalid memory_skill_synthesis_time %r; falling back to %s.",
                self.memory_skill_synthesis_time,
                DEFAULT_MEMORY_SKILL_SYNTHESIS_TIME,
            )
            self.memory_skill_synthesis_time = DEFAULT_MEMORY_SKILL_SYNTHESIS_TIME
        else:
            self.memory_skill_synthesis_time = synthesis_time


@dataclass(frozen=True)
class MemoryControls:
    """Resolved memory feature switches used by agent and worker wiring."""

    profile_enabled: bool
    observations_enabled: bool
    observation_writer: MemoryObservationWriter
    workers_enabled: bool

    @classmethod
    def from_config(cls, config: JWConfig) -> MemoryControls:
        return cls(
            profile_enabled=config.memory_profile_enabled,
            observations_enabled=config.memory_observations_enabled,
            observation_writer=config.memory_observation_writer,
            workers_enabled=config.memory_workers_enabled,
        )

    @property
    def memory_enabled(self) -> bool:
        return self.profile_enabled or self.observations_enabled

    def observation_tool_enabled(self, target: MemoryObservationTarget) -> bool:
        return self.observations_enabled and self.observation_writer.enables(target)

    def worker_needed(self, target: MemoryObservationTarget) -> bool:
        if not self.workers_enabled:
            return False
        match target:
            case MemoryObservationTarget.TURN_WORKER:
                return self.profile_enabled or self.observation_tool_enabled(target)
            case MemoryObservationTarget.SUBAGENT_WORKER:
                return self.profile_enabled or self.observation_tool_enabled(target)
            case MemoryObservationTarget.AGENT:
                return False


# =============================================================================
# Config file operations
# =============================================================================


def load_config() -> JWConfig:
    """Load configuration from file.

    Returns:
        JWConfig instance with values from file, or defaults if
        file doesn't exist.
    """
    config_path = get_config_path()

    if not config_path.exists():
        return JWConfig()

    try:
        with open(config_path, encoding="utf-8") as f:
            data = yaml.safe_load(f) or {}

        # Filter to only valid fields
        valid_fields = {f.name for f in fields(JWConfig)}
        filtered_data = {k: v for k, v in data.items() if k in valid_fields}

        return JWConfig(**filtered_data)
    except Exception:
        # On any error, return defaults
        return JWConfig()


def save_config(config: JWConfig) -> None:
    """Save configuration to file.

    Args:
        config: JWConfig instance to save.
    """
    config_path = get_config_path()
    config_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        config_path.parent.chmod(0o700)
    except OSError:
        pass

    data = _config_to_dict(config)

    # Save all fields including empty API keys (users can set them via env vars instead)
    f = tempfile.NamedTemporaryFile(
        "w", dir=config_path.parent, encoding="utf-8", delete=False
    )
    try:
        with f:
            yaml.safe_dump(
                data, f, default_flow_style=False, sort_keys=False, allow_unicode=True
            )
        os.replace(f.name, config_path)
    finally:
        Path(f.name).unlink(missing_ok=True)


def reset_config() -> None:
    """Reset configuration to defaults by deleting the config file."""
    config_path = get_config_path()
    if config_path.exists():
        config_path.unlink()


def _config_to_dict(config: JWConfig) -> dict[str, Any]:
    """Return a plain serializable config dict."""
    return {key: _plain_config_value(value) for key, value in asdict(config).items()}


# =============================================================================
# Config value operations
# =============================================================================


def _coerce_value(value: Any, field_type: Any) -> Any:
    """Coerce a value to the expected field type.

    Args:
        value: The value to coerce.
        field_type: The target type (from dataclass field).

    Returns:
        The coerced value.

    Raises:
        ValueError: If the value cannot be coerced.
        TypeError: If the value cannot be coerced.
    """
    if _is_str_enum_type(field_type):
        return field_type(str(value).strip().lower())
    if field_type == "bool" or field_type is bool:
        if isinstance(value, str):
            return value.lower() in ("true", "1", "yes", "on")
        return bool(value)
    if field_type == "int" or field_type is int:
        return int(value)
    if field_type == "float" or field_type is float:
        return float(value)
    return str(value)


def _plain_config_value(value: Any) -> Any:
    """Return the persisted/user-facing representation for a config value."""
    return value.value if isinstance(value, StrEnum) else value


@lru_cache(maxsize=1)
def _config_field_types() -> dict[str, Any]:
    """Return resolved dataclass annotations for config fields."""
    return get_type_hints(JWConfig)


def _config_field_type(key: str, fallback: Any) -> Any:
    """Return the resolved dataclass annotation for a config field."""
    return _config_field_types().get(key, fallback)


def _is_str_enum_type(field_type: Any) -> bool:
    return isinstance(field_type, type) and issubclass(field_type, StrEnum)


def _normalize_str_enum_fields(config: JWConfig) -> None:
    """Normalize all StrEnum config fields, falling back to field defaults."""
    for field in fields(config):
        field_type = _config_field_type(field.name, field.type)
        if not _is_str_enum_type(field_type):
            continue

        raw_value = getattr(config, field.name)
        try:
            value = _coerce_value(raw_value, field_type)
        except (ValueError, TypeError):
            default = field.default
            logging.getLogger(__name__).warning(
                "Invalid %s %r; falling back to %s.",
                field.name,
                raw_value,
                _plain_config_value(default),
            )
            value = default
        setattr(config, field.name, value)


def get_config_value(key: str) -> Any:
    """Get a single configuration value.

    Args:
        key: Configuration key name.

    Returns:
        The value, or None if key doesn't exist.
    """
    if key == "custom_openai_accounts":
        return None
    config = load_config()
    value = getattr(config, key, None)
    return _plain_config_value(value)


def set_config_value(key: str, value: Any) -> bool:
    """Set a single configuration value.

    Args:
        key: Configuration key name.
        value: New value.

    Returns:
        True if successful, False if key is invalid.
    """
    valid_fields = {f.name for f in fields(JWConfig)}
    if key not in valid_fields or key == "custom_openai_accounts":
        return False

    config = load_config()

    # Type coercion based on field type
    field_info = next(f for f in fields(JWConfig) if f.name == key)
    field_type = _config_field_type(key, field_info.type)

    # __post_init__ only clamps on load, so validate here too. Reject bool before coercion
    # (_coerce_value(True, int) would turn it into 1 and slip past).
    if key == "sandbox_execute_timeout" and isinstance(value, bool):
        return False

    try:
        value = _coerce_value(value, field_type)
    except (ValueError, TypeError):
        return False

    if key == "sandbox_execute_timeout" and value <= 0:
        return False
    if key == "memory_skill_synthesis_time":
        value = _normalize_hhmm(value)
        if value is None:
            return False

    setattr(config, key, value)
    save_config(config)
    return True


def list_config() -> dict[str, Any]:
    """List all configuration values.

    Returns:
        Dictionary of all configuration key-value pairs.
    """
    data = _config_to_dict(load_config())
    data.pop("custom_openai_accounts", None)
    return data


# =============================================================================
# Effective configuration (merging sources)
# =============================================================================

# Environment variable mappings
_ENV_MAPPINGS = {
    "anthropic_api_key": "ANTHROPIC_API_KEY",
    "anthropic_base_url": "ANTHROPIC_BASE_URL",
    "anthropic_auth_mode": "JW_ANTHROPIC_AUTH_MODE",
    "openai_api_key": "OPENAI_API_KEY",
    "openai_auth_mode": "JW_OPENAI_AUTH_MODE",
    "nvidia_api_key": "NVIDIA_API_KEY",
    "google_api_key": "GOOGLE_API_KEY",
    "minimax_api_key": "MINIMAX_API_KEY",
    "minimax_base_url": "MINIMAX_BASE_URL",
    "siliconflow_api_key": "SILICONFLOW_API_KEY",
    "openrouter_api_key": "OPENROUTER_API_KEY",
    "deepseek_api_key": "DEEPSEEK_API_KEY",
    "zhipu_api_key": "ZHIPU_API_KEY",
    "volcengine_api_key": "VOLCENGINE_API_KEY",
    "dashscope_api_key": "DASHSCOPE_API_KEY",
    "dashscope_base_url": "DASHSCOPE_BASE_URL",
    "dashscope_proxy_mode": "JW_DASHSCOPE_PROXY_MODE",
    "moonshot_api_key": "MOONSHOT_API_KEY",
    "kimi_api_key": "KIMI_API_KEY",
    "custom_openai_api_key": "CUSTOM_OPENAI_API_KEY",
    "custom_openai_base_url": "CUSTOM_OPENAI_BASE_URL",
    "custom_anthropic_api_key": "CUSTOM_ANTHROPIC_API_KEY",
    "custom_anthropic_base_url": "CUSTOM_ANTHROPIC_BASE_URL",
    "ollama_base_url": "OLLAMA_BASE_URL",
    "tavily_api_key": "TAVILY_API_KEY",
    "pdf_cloud_provider": "JW_PDF_CLOUD_PROVIDER",
    "baidu_ocr_api_key": "BAIDU_OCR_API_KEY",
    "baidu_ocr_secret_key": "BAIDU_OCR_SECRET_KEY",
    "pdf_cloud_endpoint": "JW_PDF_CLOUD_ENDPOINT",
    "pdf_cloud_api_key": "JW_PDF_CLOUD_API_KEY",
    "figure_cloud_provider": "JW_FIGURE_CLOUD_PROVIDER",
    "figure_cloud_endpoint": "JW_FIGURE_CLOUD_ENDPOINT",
    "figure_cloud_api_key": "JW_FIGURE_CLOUD_API_KEY",
    "figure_cloud_model": "JW_FIGURE_CLOUD_MODEL",
    "data_providers": "JW_DATA_PROVIDERS",
    "zenodo_endpoint": "JW_ZENODO_ENDPOINT",
    "dataverse_endpoint": "JW_DATAVERSE_ENDPOINT",
    "openalex_endpoint": "JW_OPENALEX_ENDPOINT",
    "default_mode": "JW_DEFAULT_MODE",
    "default_workdir": "JW_WORKSPACE_DIR",
    "ui_backend": "JW_UI_BACKEND",
    "log_level": "JW_LOG_LEVEL",
    "model_fallbacks": "JW_MODEL_FALLBACKS",
    "auxiliary_provider": "JW_AUXILIARY_PROVIDER",
    "auxiliary_model": "JW_AUXILIARY_MODEL",
    "agent_model_overrides": "JW_AGENT_MODEL_OVERRIDES",
    "reasoning_effort": "JW_REASONING_EFFORT",
    "openrouter_anthropic_prompt_cache": ("JW_OPENROUTER_ANTHROPIC_PROMPT_CACHE"),
    "dangerous_mode": "JW_DANGEROUS_MODE",
    "channel_debug_tracing": "JW_CHANNEL_DEBUG_TRACING",
    "ccproxy_port": "JW_CCPROXY_PORT",
    "use_responses_api": "JW_USE_RESPONSES_API",
    "enable_async_subagents": "JW_ENABLE_ASYNC_SUBAGENTS",
    "langgraph_dev_port": "JW_LANGGRAPH_DEV_PORT",
    "webui_port": "JW_WEBUI_PORT",
    "enable_scheduler": "JW_ENABLE_SCHEDULER",
    "scheduler_default_timezone": "JW_SCHEDULER_DEFAULT_TIMEZONE",
    "code_interpreter_timeout": "JW_CODE_INTERPRETER_TIMEOUT",
    "code_interpreter_max_result_chars": "JW_CODE_INTERPRETER_MAX_RESULT_CHARS",
    "sandbox_execute_timeout": "JW_SANDBOX_EXECUTE_TIMEOUT",
    "langgraph_dev_file_persistence": "JW_LANGGRAPH_DEV_FILE_PERSISTENCE",
    "langgraph_dev_jobs_per_worker": "JW_LANGGRAPH_DEV_JOBS_PER_WORKER",
    "recursion_limit": "JW_RECURSION_LIMIT",
    "agent_model_call_limit": "JW_AGENT_MODEL_CALL_LIMIT",
    "agent_tool_call_limit": "JW_AGENT_TOOL_CALL_LIMIT",
    "subagent_model_call_limit": "JW_SUBAGENT_MODEL_CALL_LIMIT",
    "subagent_model_call_hard_limit": "JW_SUBAGENT_MODEL_CALL_HARD_LIMIT",
    "subagent_tool_call_limit": "JW_SUBAGENT_TOOL_CALL_LIMIT",
    "memory_profile_enabled": "JW_MEMORY_PROFILE_ENABLED",
    "memory_observations_enabled": "JW_MEMORY_OBSERVATIONS_ENABLED",
    "memory_observation_writer": "JW_MEMORY_OBSERVATION_WRITER",
    "memory_workers_enabled": "JW_MEMORY_WORKERS_ENABLED",
    "memory_skill_synthesis_enabled": "JW_MEMORY_SKILL_SYNTHESIS_ENABLED",
    "memory_skill_synthesis_mode": "JW_MEMORY_SKILL_SYNTHESIS_MODE",
    "memory_skill_synthesis_cadence": "JW_MEMORY_SKILL_SYNTHESIS_CADENCE",
    "memory_skill_synthesis_time": "JW_MEMORY_SKILL_SYNTHESIS_TIME",
}


def get_effective_config(
    cli_overrides: dict[str, Any] | None = None,
) -> JWConfig:
    """Get effective configuration by merging all sources.

    Priority (highest to lowest):
        1. CLI arguments (cli_overrides)
        2. Environment variables
        3. Config file
        4. Defaults

    Args:
        cli_overrides: Dictionary of CLI argument overrides.

    Returns:
        JWConfig with merged values.
    """
    load_dotenv(find_dotenv(usecwd=True), override=True)

    # Start with file config (includes defaults for missing values)
    config = load_config()
    data = _config_to_dict(config)

    # Apply environment variable overrides
    for config_key, env_key in _ENV_MAPPINGS.items():
        env_value = os.environ.get(env_key)
        if env_value:
            field_info = next(f for f in fields(JWConfig) if f.name == config_key)
            try:
                data[config_key] = _coerce_value(
                    env_value,
                    _config_field_type(config_key, field_info.type),
                )
            except (ValueError, TypeError):
                pass

    # Apply CLI overrides (highest priority)
    if cli_overrides:
        for key, value in cli_overrides.items():
            if value is not None and key in data:
                data[key] = value

    return JWConfig(**data)


_CONFIG_APPLIED_ENV_KEYS_VAR = "JW_CONFIG_APPLIED_ENV_KEYS"

# Config fields copied into provider SDK environment variables. The env var
# remains compatibility surface for LangChain/provider SDKs; the provenance
# marker records which values came from config.yaml rather than the user's
# shell so a later config reload may refresh them without overriding shell
# exports.
_CONFIG_ENV_FIELDS: tuple[tuple[str, str], ...] = (
    ("anthropic_api_key", "ANTHROPIC_API_KEY"),
    ("anthropic_base_url", "ANTHROPIC_BASE_URL"),
    ("openai_api_key", "OPENAI_API_KEY"),
    ("nvidia_api_key", "NVIDIA_API_KEY"),
    ("google_api_key", "GOOGLE_API_KEY"),
    ("minimax_api_key", "MINIMAX_API_KEY"),
    ("minimax_base_url", "MINIMAX_BASE_URL"),
    ("siliconflow_api_key", "SILICONFLOW_API_KEY"),
    ("openrouter_api_key", "OPENROUTER_API_KEY"),
    ("deepseek_api_key", "DEEPSEEK_API_KEY"),
    ("zhipu_api_key", "ZHIPU_API_KEY"),
    ("volcengine_api_key", "VOLCENGINE_API_KEY"),
    ("dashscope_api_key", "DASHSCOPE_API_KEY"),
    ("dashscope_base_url", "DASHSCOPE_BASE_URL"),
    ("moonshot_api_key", "MOONSHOT_API_KEY"),
    ("kimi_api_key", "KIMI_API_KEY"),
    ("custom_openai_api_key", "CUSTOM_OPENAI_API_KEY"),
    ("custom_openai_base_url", "CUSTOM_OPENAI_BASE_URL"),
    ("custom_anthropic_api_key", "CUSTOM_ANTHROPIC_API_KEY"),
    ("custom_anthropic_base_url", "CUSTOM_ANTHROPIC_BASE_URL"),
    ("ollama_base_url", "OLLAMA_BASE_URL"),
    ("tavily_api_key", "TAVILY_API_KEY"),
    ("reasoning_effort", "JW_REASONING_EFFORT"),
    ("use_responses_api", "JW_USE_RESPONSES_API"),
)


def _env_value_fingerprint(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _config_applied_env_entries() -> dict[str, str]:
    raw = os.environ.get(_CONFIG_APPLIED_ENV_KEYS_VAR, "")
    entries: dict[str, str] = {}
    for part in raw.split(","):
        if not part:
            continue
        key, separator, fingerprint = part.partition(":")
        if key and separator:
            entries[key] = fingerprint
    return entries


def external_env_value(key: str) -> str:
    value = os.environ.get(key, "")
    if _config_applied_env_entries().get(key) == _env_value_fingerprint(value):
        return ""
    return value


def refresh_custom_openai_env(config: JWConfig) -> None:
    for key, value in (
        ("CUSTOM_OPENAI_API_KEY", config.custom_openai_api_key),
        ("CUSTOM_OPENAI_BASE_URL", config.custom_openai_base_url),
    ):
        if os.environ.get(key) and not external_env_value(key):
            _apply_config_env_value(key, value)


def _write_config_applied_env_entries(entries: dict[str, str]) -> None:
    if entries:
        os.environ[_CONFIG_APPLIED_ENV_KEYS_VAR] = ",".join(
            f"{key}:{entries[key]}" for key in sorted(entries)
        )
    else:
        os.environ.pop(_CONFIG_APPLIED_ENV_KEYS_VAR, None)


def _apply_config_env_value(env_key: str, value: str) -> None:
    """Apply one config-owned env value without overriding shell exports.

    First application remains set-if-unset. Once a variable was installed from
    config.yaml, later applications may update or remove it while the value is
    byte-for-byte the one config installed. If a caller edits that env var in
    the live process, ownership reverts to the caller and config will not
    override the edit. Fingerprints — not secret values — are recorded in the
    provenance list inherited by langgraph-dev subprocesses.
    """
    entries = _config_applied_env_entries()
    original = dict(entries)
    current = os.environ.get(env_key)
    fingerprint = entries.get(env_key)
    current_is_config_owned = (
        fingerprint is not None
        and current is not None
        and _env_value_fingerprint(current) == fingerprint
    )

    if value:
        if current is None or current_is_config_owned:
            os.environ[env_key] = value
            entries[env_key] = _env_value_fingerprint(value)
        elif fingerprint is not None and current != value:
            # The live value no longer matches what config installed: treat it
            # as a deliberate process-local override and stop claiming ownership.
            entries.pop(env_key, None)
    elif fingerprint is not None:
        if current is None or current_is_config_owned:
            os.environ.pop(env_key, None)
        entries.pop(env_key, None)

    if entries != original:
        _write_config_applied_env_entries(entries)


def apply_config_to_env(config: JWConfig) -> None:
    """Apply config API keys to provider-SDK environment variables.

    This allows the config file to provide API keys that downstream
    libraries (like langchain-anthropic) can pick up. Values first installed
    from config remain config-owned and may be refreshed by a later apply;
    values that already existed in the shell are never overridden.

    Args:
        config: Configuration to apply.
    """
    for field, env_key in _CONFIG_ENV_FIELDS:
        value = str(getattr(config, field, "") or "")
        _apply_config_env_value(env_key, value)

    prompt_cache_value = "" if config.openrouter_anthropic_prompt_cache else "false"
    _apply_config_env_value("JW_OPENROUTER_ANTHROPIC_PROMPT_CACHE", prompt_cache_value)

    # Round-trip dangerous_mode to env so it survives a fresh get_effective_config()
    # (warning banner, run_in_background) and is inherited by the langgraph dev
    # subprocess — otherwise a --dangerous CLI flag (not persisted to file/env)
    # is invisible to those consumers while the backend is already unconfined.
    # Bidirectional: clear it when off so a re-apply with a lower config (or a
    # stale value) can't leave the process stuck in dangerous mode.
    if config.dangerous_mode:
        os.environ["JW_DANGEROUS_MODE"] = "true"
    else:
        os.environ.pop("JW_DANGEROUS_MODE", None)
