"""Configuration and model helpers shared by runtime features."""

import logging
from pathlib import Path

from . import paths as _paths_mod
from .config import (
    DEFAULT_AGENT_MODEL_CALL_LIMIT,
    DEFAULT_AGENT_TOOL_CALL_LIMIT,
    DEFAULT_SUBAGENT_MODEL_CALL_LIMIT,
    DEFAULT_SUBAGENT_TOOL_CALL_LIMIT,
    MemoryControls,
    MemoryObservationTarget,
    apply_config_to_env,
    get_effective_config,
)
from .memory import MemorySourceType
from .prompts import get_system_prompt
from .subagents.skill_registry import skills_for_agent as _skills_for_agent

# Suppress noisy warnings from deepagents skill loader
# (non-string frontmatter fields, etc.).
logging.getLogger("deepagents.middleware.skills").setLevel(logging.ERROR)

# =============================================================================
# Constants
# =============================================================================

SUBAGENTS_CONFIG = Path(__file__).parent / "subagents"
SKILLS_DIR = str(Path(__file__).parent / "subagents")

# Keep the root Agent's on-demand catalog bounded to orchestration/release
# capabilities. Role-specific skills are injected only into the six Solar
# specialist graphs via ``_inject_subagent_middleware``.
DEFAULT_SKILL_SOURCES = tuple(_skills_for_agent("JW"))
HYPOTHESIS_SUBAGENT_MODEL_CALL_LIMIT_FLOOR = 32


def _main_skill_sources() -> list[str]:
    """Return the registry-governed Skill sources for the JW main agent."""
    from .subagents.skill_registry import skills_for_agent

    return skills_for_agent("JW")


# ``deepagents`` expands every ``SkillsMiddleware`` source with a single
# ``backend.ls(source)`` and treats the result as skill *directories*, so a
# source must be the parent directory of skill dirs.  One source per skill
# (``/skills/<name>``) therefore loads nothing at all; the aggregate root is
# the only shape that works.  The per-agent allowlist is enforced inside the
# backend instead — see ``jw.backends.ScopedSkillsBackend``.
SKILLS_ROOT_SOURCE = "/skills/"


def _skill_names_from_sources(sources: object) -> list[str]:
    """Extract bare skill names from ``/skills/<name>`` sources, deduped."""
    from .backends import skill_name_from_virtual_path

    names: list[str] = []
    for source in sources or ():  # type: ignore[union-attr]
        name = skill_name_from_virtual_path(str(source))
        if name and name not in names:
            names.append(name)
    return names


def _scoped_skills_backend(skills_backend, skill_sources):
    """Wrap a skills backend so only ``skill_sources`` stay discoverable.

    ``skills_backend`` is either a backend instance (CLI path) or a lazy
    backend factory taking the tool runtime (web path); both are supported.
    The wrapper is not a ``BackendProtocol`` so ``_resolve_backend`` passes the
    instance through untouched and calls the factory normally.
    """
    from deepagents.backends.protocol import BackendProtocol

    from .backends import ScopedSkillsBackend

    allowed = _skill_names_from_sources(skill_sources)
    if callable(skills_backend) and not isinstance(skills_backend, BackendProtocol):

        def _scoped_factory(*args, **kwargs):
            return ScopedSkillsBackend(skills_backend(*args, **kwargs), allowed)

        return _scoped_factory

    return ScopedSkillsBackend(skills_backend, allowed)


def _install_scoped_skills_middleware(spec: dict, skills_backend) -> None:
    """Turn a subagent spec's raw ``skills`` list into a scoped ``SkillsMiddleware``.

    ``deepagents`` would otherwise build ``SkillsMiddleware(sources=spec["skills"])``
    over the *shared* agent backend — one source per skill, which loads nothing,
    and no per-agent allowlist.  Here the allowlist lives in the backend view
    (``_scoped_skills_backend``) and the middleware reads the aggregate root.
    """
    declared = spec.pop("skills", None)
    sources = [str(source) for source in declared or ()]
    if not sources:
        return

    from deepagents.middleware.skills import SkillsMiddleware

    middleware = spec.setdefault("middleware", [])
    middleware.insert(
        0,
        SkillsMiddleware(
            backend=_scoped_skills_backend(skills_backend, sources),
            sources=[SKILLS_ROOT_SOURCE],
        ),
    )


def _positive_call_limit(value: object, fallback: int | None) -> int | None:
    """Normalize a configured call budget; zero disables the limit."""
    if isinstance(value, bool):
        return fallback
    if isinstance(value, int):
        return value if value > 0 else None
    return fallback


def _call_limit_middleware(
    cfg,
    *,
    subagent: bool,
    model_limit_override: int | None = None,
    model_limit_floor: int | None = None,
) -> list[object]:
    """Build LangChain's stateful loop guards from JW configuration."""
    from langchain.agents.middleware import (
        ModelCallLimitMiddleware,
        ToolCallLimitMiddleware,
    )

    if subagent:
        model_limit = _positive_call_limit(
            (
                model_limit_override
                if model_limit_override is not None
                else getattr(cfg, "subagent_model_call_limit", None)
            ),
            DEFAULT_SUBAGENT_MODEL_CALL_LIMIT,
        )
        hard_model_limit = _positive_call_limit(
            getattr(cfg, "subagent_model_call_hard_limit", None),
            None,
        )
        if model_limit is not None and hard_model_limit is not None:
            model_limit = min(model_limit, hard_model_limit)
        tool_limit = _positive_call_limit(
            getattr(cfg, "subagent_tool_call_limit", None),
            DEFAULT_SUBAGENT_TOOL_CALL_LIMIT,
        )
    else:
        model_limit = _positive_call_limit(
            getattr(cfg, "agent_model_call_limit", None),
            DEFAULT_AGENT_MODEL_CALL_LIMIT,
        )
        tool_limit = _positive_call_limit(
            getattr(cfg, "agent_tool_call_limit", None),
            DEFAULT_AGENT_TOOL_CALL_LIMIT,
        )
    if model_limit is not None and model_limit_floor is not None:
        model_limit = max(model_limit, model_limit_floor)

    middleware: list[object] = []
    if tool_limit is not None:
        # Let the model see a blocked-tool result and produce a truthful partial
        # handoff instead of ending on an opaque framework error.
        middleware.append(
            ToolCallLimitMiddleware(
                run_limit=tool_limit,
                exit_behavior="continue",
            )
        )
    if model_limit is not None:
        # Hard termination fallback if the model ignores repeated blocked-tool
        # results and continues asking for tools.
        middleware.append(
            ModelCallLimitMiddleware(
                run_limit=model_limit,
                exit_behavior="end",
            )
        )
    return middleware


def _resolve_subagent_dirs(
    bundles: list[str] | None = None,
) -> list[Path]:
    """Return the sub-agent config directories to load, honouring bundles.

    Thin wrapper around :func:`JW.subagents._registry.resolve_bundle_dirs`
    so the rest of this module keeps a single call-site. ``bundles=None``
    enables every discovered bundle (the historical default behaviour);
    pass an explicit list (e.g. ``["core"]``) to restrict which domain
    bundles are active for a deployment.

    Falls back to ``[SUBAGENTS_CONFIG]`` if the registry is unavailable so
    the agent still boots against a legacy flat ``subagents/`` layout.
    """
    try:
        from .subagents._registry import resolve_bundle_dirs

        dirs = resolve_bundle_dirs(SUBAGENTS_CONFIG, bundles=bundles)
        if dirs:
            return dirs
    except Exception:  # pragma: no cover - defensive fallback
        pass
    return [SUBAGENTS_CONFIG]


# =============================================================================
# Lazy state — initialized on first use, not at import time
# =============================================================================

_config = None
_chat_model = None
# Track the (model, provider) binding of _chat_model so cache invalidates
# when config.model/provider change (e.g. via /model). Without this,
# _ensure_chat_model() returns the stale cached instance even after
# _ensure_config(new_cfg) has overwritten the active config — causing
# /model switch to lag one step (see issue #179).
_chat_model_key: tuple[str | None, str | None] | None = None

# Auxiliary model for background/helper LLM calls (memory workers + main-agent
# tool selector). Cached separately from the main model; falls back to the main
# instance when the auxiliary_* config fields are empty (see
# _ensure_auxiliary_chat_model).
_auxiliary_chat_model = None
_auxiliary_chat_model_key: tuple[str | None, str | None] | None = None

# Cache MCP tools by the effective config signature to avoid reconnecting
# to MCP servers on every `/new` when config is unchanged.
_MCP_TOOLS_CACHE_KEY: str | None = None
_MCP_TOOLS_CACHE_VALUE: dict[str, list] | None = None

# =============================================================================
# Lazy initialization helpers
# =============================================================================


def set_active_config(cfg) -> None:
    """Commit *cfg* as the active module config.

    Callers such as ``/model`` use this after a requested configuration has
    been validated.
    """
    global _config
    _config = cfg
    apply_config_to_env(cfg)


def _apply_env_from_config(cfg) -> None:
    """Apply *cfg*'s API-key env vars without caching it as ``_config``.

    ``apply_config_to_env`` preserves shell-owned exports and refreshes only
    config-owned values.
    """
    apply_config_to_env(cfg)


def _ensure_config(config=None):
    """Return cached config.  If *config* is passed, cache and use it."""
    if config is not None:
        set_active_config(config)
    if _config is None:
        set_active_config(get_effective_config())
    return _config


def reload_agent_configuration(config=None):
    """Reload config from disk and invalidate cached model objects."""
    global _chat_model, _chat_model_key
    global _auxiliary_chat_model, _auxiliary_chat_model_key

    cfg = config if config is not None else get_effective_config()
    set_active_config(cfg)
    _chat_model = None
    _chat_model_key = None
    _auxiliary_chat_model = None
    _auxiliary_chat_model_key = None
    return cfg


def _build_chat_model(cfg):
    """Build a chat model from *cfg* without writing any module globals.

    Pure-construction counterpart to ``_ensure_chat_model``, used by ``/model``
    to verify a switch before committing without touching the cached model.
    """
    from .llm import get_chat_model

    return get_chat_model(model=cfg.model, provider=cfg.provider)


def _replace_chat_model(instance, key: tuple[str | None, str | None]) -> None:
    """Install a new chat model and propagate the related invariants.

    Single write point for ``_chat_model`` / ``_chat_model_key``: both
    ``_ensure_chat_model`` (cache-miss
    rebuild) and ``set_chat_model`` (explicit switch via ``/model``)
    funnel through here so the three globals can never drift.
    """
    global _chat_model, _chat_model_key
    _chat_model = instance
    _chat_model_key = key


def _ensure_chat_model():
    """Return cached chat model, rebuilding if cfg.model/provider changed.

    The cache key is the current config's ``(model, provider)``. A changed key
    rebuilds the model after a configuration update.
    """
    cfg = _ensure_config()
    key = (cfg.model, cfg.provider)
    if _chat_model is None or _chat_model_key != key:
        _replace_chat_model(_build_chat_model(cfg), key)
    return _chat_model


def _ensure_auxiliary_chat_model():
    """Return the auxiliary chat model for background/helper LLM calls.

    Resolves ``(cfg.auxiliary_model or cfg.model, cfg.auxiliary_provider or
    cfg.provider)``. When the auxiliary fields are empty — or resolve to the same
    ``(model, provider)`` pair as the main model — returns the main
    ``_ensure_chat_model()`` instance directly, so no second client is built.
    Otherwise it is cached separately under its own key. Onboard sets the
    provider alongside the model, so the ``or cfg.provider`` fallback only
    matters for a model set without an explicit auxiliary provider.
    """
    global _auxiliary_chat_model, _auxiliary_chat_model_key
    from .llm import get_chat_model

    cfg = _ensure_config()
    aux_model = cfg.auxiliary_model or cfg.model
    aux_provider = cfg.auxiliary_provider or cfg.provider
    if (aux_model, aux_provider) == (cfg.model, cfg.provider):
        return _ensure_chat_model()
    key = (aux_model, aux_provider)
    if _auxiliary_chat_model is None or _auxiliary_chat_model_key != key:
        _auxiliary_chat_model = get_chat_model(model=aux_model, provider=aux_provider)
        _auxiliary_chat_model_key = key
    return _auxiliary_chat_model


def set_chat_model(model: str, provider: str | None = None):
    """Replace the cached chat model with a new one.

    Called by ``/model`` to switch the LLM mid-session.  No-op when the
    cache already holds the requested ``(model, provider)`` — avoids
    spawning a second ``get_chat_model`` instance (and its HTTP client)
    under the ``/model`` flow where ``_ensure_chat_model`` has already
    rebuilt ``_chat_model`` during agent loading.
    Returns the current chat model instance.
    """
    from .llm import get_chat_model

    # Invalidate the auxiliary cache too: when auxiliary_* is empty it mirrors
    # the main model, so a /model switch must let it re-resolve to the new main.
    global _auxiliary_chat_model, _auxiliary_chat_model_key
    _auxiliary_chat_model = None
    _auxiliary_chat_model_key = None

    key = (model, provider)
    if _chat_model is None or _chat_model_key != key:
        _replace_chat_model(get_chat_model(model=model, provider=provider), key)
    return _chat_model


def set_chat_model_instance(instance, key: tuple[str | None, str | None]) -> None:
    """Commit an already-built chat model *instance* as the active model.

    Companion to ``set_active_config``: installs a model that
    ``_build_chat_model`` already constructed (e.g. during a ``/model`` verify)
    without rebuilding it, keeping ``_chat_model`` and ``_chat_model_key`` in
    sync via ``_replace_chat_model``. Unlike
    ``set_chat_model``, the caller owns the ``(model, provider)`` *key*.
    """
    _replace_chat_model(instance, key)


# =============================================================================
# MCP caching
# =============================================================================


# =============================================================================
# Agent construction helpers
# =============================================================================


def _configured_system_prompt(cfg) -> str:
    # In dangerous mode the agent works on the real filesystem; give it the real
    # cwd so it can use absolute paths instead of the virtual `/` workspace root.
    real_cwd = str(_paths_mod.resolve_virtual_path("/")) if cfg.dangerous_mode else None
    return get_system_prompt(
        dangerous=cfg.dangerous_mode,
        cwd=real_cwd,
    )


def _inject_subagent_middleware(
    subs: list[dict],
    *,
    workspace_dir: str | Path | None = None,
    cfg=None,
    chat_model=None,
    skills_backend=None,
) -> None:
    """Ensure every subagent gets error handling and context management middleware.

    Without this, subagent tool errors are caught by LangGraph's default
    ToolNode handler which produces terse messages without tracebacks or
    retry guidance — reducing the subagent's ability to self-recover.

    *chat_model*, when provided, is forwarded to the subagents'
    ``create_context_editing_middleware``.

    *skills_backend*, when provided, makes each spec's declared ``skills`` list
    authoritative: the spec entry is converted into a scoped ``SkillsMiddleware``
    over the aggregate skills root (see ``_scoped_skills_backend``) and the raw
    ``skills`` key is dropped.  When it is ``None`` the declared list is left in
    place for ``deepagents`` to consume when no scoped backend is available.
    """
    from .middleware import (
        AutomaticExperimentTerminalGuardMiddleware,
        ContextOverflowMapperMiddleware,
        ContractToolAllowlistMiddleware,
        FileToolArgumentsMiddleware,
        QwenToolCompatibilityMiddleware,
        TaskCancellationMiddleware,
        ToolErrorHandlerMiddleware,
        create_context_editing_middleware,
        create_knowledge_context_middleware,
        create_memory_lifecycle_middleware,
        create_memory_middleware,
        create_runtime_context_middleware,
        default_memory_scheduler,
    )
    from .middleware.run_progress import RunProgressMiddleware

    cfg = cfg if cfg is not None else _ensure_config()
    memory_controls = MemoryControls.from_config(cfg)
    memory_dir = str(_paths_mod.MEMORIES_DIR)
    memory_scheduler = default_memory_scheduler()
    for sa in subs:
        name = str(sa.get("name") or "sub-agent")
        model_call_limit = sa.pop("_model_call_limit", None)
        source_type = MemorySourceType.SUBAGENT
        memory_middleware = create_memory_middleware(
            memory_dir,
            workspace_dir=workspace_dir,
            source_type=source_type,
            source_agent=name,
            enable_profile_memory=memory_controls.profile_enabled,
            enable_observation_memory=memory_controls.observations_enabled,
            enable_observation_tool=memory_controls.observation_tool_enabled(
                MemoryObservationTarget.AGENT
            ),
            memory_scheduler=memory_scheduler,
        )
        middleware = [
            RunProgressMiddleware(),
            TaskCancellationMiddleware(),
            FileToolArgumentsMiddleware(),
            *(
                [AutomaticExperimentTerminalGuardMiddleware()]
                if name == "solar-experiment"
                else []
            ),
            *_call_limit_middleware(
                cfg,
                subagent=True,
                model_limit_override=model_call_limit,
                model_limit_floor=(
                    HYPOTHESIS_SUBAGENT_MODEL_CALL_LIMIT_FLOOR
                    if name == "solar-hypothesis"
                    else None
                ),
            ),
            # Subagents share the main agent's model: use the threaded
            # ``chat_model`` on the pure path, else defer to the factory's
            # ``_ensure_chat_model()`` fallback (when ``chat_model=None``).
            create_context_editing_middleware(chat_model),
            create_runtime_context_middleware(workspace_dir=workspace_dir),
            create_knowledge_context_middleware(),
            ToolErrorHandlerMiddleware(),
            ContextOverflowMapperMiddleware(),
        ]
        if memory_controls.memory_enabled:
            middleware.append(memory_middleware)
        if memory_controls.worker_needed(MemoryObservationTarget.SUBAGENT_WORKER):
            middleware.append(
                create_memory_lifecycle_middleware(
                    memory_dir,
                    workspace_dir=workspace_dir,
                    project_id=memory_middleware.project_id,
                    source_type=MemorySourceType.SUBAGENT,
                    source_agent=name,
                    memory_scheduler=memory_scheduler,
                )
            )
        restrict_tools = bool(sa.pop("_restrict_tools", False))
        if restrict_tools:
            allowed_tools = frozenset(
                tool_name
                for tool in sa.get("tools", [])
                if isinstance((tool_name := getattr(tool, "name", None)), str)
            )
            # Keep this last: DeepAgents prepends filesystem middleware and
            # other middleware may inject tools.  The closed-contract filter
            # must see and remove all of them before the model call.
            middleware.append(ContractToolAllowlistMiddleware(allowed_tools))
        # Keep this last so Qwen validates the exact specialist tool set after
        # capability filtering and can disable thinking for forced tool calls.
        middleware.append(QwenToolCompatibilityMiddleware(default_model=cfg.model))
        sa.setdefault("middleware", []).extend(middleware)
        if skills_backend is not None:
            _install_scoped_skills_middleware(sa, skills_backend)


def _ensure_general_purpose_subagent(
    subs: list[dict], *, skill_sources: list[str] | None = None
) -> None:
    """Materialize DeepAgents' default subagent so our middleware wraps it.

    *skill_sources*, when provided, is the already-filtered skill allowlist the
    general-purpose subagent may load (assigned + installed - disabled).  It is
    converted into a scoped ``SkillsMiddleware`` by
    ``_inject_subagent_middleware``.  When omitted (the standalone async-subagent
    factory path, which has no backend yet) no ``skills`` key is added, so
    DeepAgents does not fall back to an unscoped catalog.
    """
    from deepagents.middleware.subagents import GENERAL_PURPOSE_SUBAGENT

    name = GENERAL_PURPOSE_SUBAGENT["name"]
    if any(sa.get("name") == name for sa in subs):
        return

    spec = {**GENERAL_PURPOSE_SUBAGENT}
    if skill_sources:
        spec["skills"] = list(skill_sources)
    subs.insert(0, spec)


def _apply_agent_model_overrides(subs: list, *, cfg=None) -> list:
    """Pin a per-agent chat model on sync (in-process) sub-agent specs.

    Async sub-agents resolve their model remotely per run (see
    ``_maybe_swap_async_subagents`` + ``ConfigurableModelMiddleware``); sync
    ones compile a graph in-process whose model falls back to the main
    agent's when the spec carries no ``model``. When
    ``cfg.agent_model_overrides`` names a sync sub-agent, build its chat
    model via jw's own routing (``get_chat_model``) and set it on the spec so
    deepagents compiles that sub-agent against the pinned model.

    Mutates ``subs`` in place and returns it. Only fires on an override hit
    whose model differs from the global — an empty/unmatched override string
    leaves every spec untouched, so behaviour is identical to single-model.
    """
    cfg = cfg if cfg is not None else _ensure_config()
    global_model = getattr(cfg, "model", None)
    for s in subs:
        if not isinstance(s, dict) or "graph_id" in s or "model" in s:
            continue  # async / compiled / already pinned
        from .llm.patches import _resolve_agent_model

        model, provider = _resolve_agent_model(cfg, s.get("name"))
        if not model or model == global_model:
            continue
        from .llm import get_chat_model

        s["model"] = get_chat_model(model=model, provider=provider)
    return subs


def _validate_agent_harness(
    subs: list[dict],
    *,
    tool_bundles,
    main_tools,
    middleware,
) -> None:
    """Fail startup when the product manifest drifts from runtime ownership."""

    from .agent_harness import DEEP_AGENT_CORE_TOOLS, validate_capability_manifest

    runtime_tool_names = set(DEEP_AGENT_CORE_TOOLS)
    for tool in main_tools:
        name = getattr(tool, "name", None)
        if isinstance(name, str):
            runtime_tool_names.add(name)
    for item in middleware:
        for tool in getattr(item, "tools", ()):
            name = getattr(tool, "name", None)
            if isinstance(name, str):
                runtime_tool_names.add(name)

    missing = validate_capability_manifest(
        tool_bundle_names=tool_bundles,
        specialist_names=(
            str(spec.get("name"))
            for spec in subs
            if isinstance(spec, dict) and spec.get("name")
        ),
        runtime_tool_names=runtime_tool_names,
    )
    if missing:
        raise RuntimeError(
            "agent capability manifest has unresolved runtime owners: "
            + ", ".join(missing)
        )


def _get_default_middleware(
    *,
    for_async_subagent: bool = False,
    workspace_dir: str | Path | None = None,
    cfg=None,
    chat_model=None,
    memory_source_agent: str = "JW",
    allowed_tools: frozenset[str] | None = None,
    backend_factory=None,
    skills_backend=None,
    skill_sources: list[str] | None = None,
    model_call_limit_override: int | None = None,
):
    """Build the default middleware list.

    Args:
        for_async_subagent: When True, omit middleware that would deadlock a
            deployed async sub-agent. Specifically: ``AskUserMiddleware`` uses
            ``interrupt()`` to pause the graph waiting for a user reply, but
            async sub-agents run in the ``langgraph dev`` subprocess where
            the parent only holds a ``task_id`` and has no UI path to surface
            (or resume) an interrupt — the sub-agent would hang forever the
            first time it called ``ask_user``. This mirrors the same reason
            ``subagents/_factory.py`` deliberately skips ``interrupt_on=`` on
            the deepagents level. Defaults to False (full middleware list)
            for the CLI's in-process agent.
        cfg: Explicit config to use instead of the cached ``_config``.
        chat_model: Explicit model to bind instead of ``_ensure_chat_model()``
            (avoids writing module globals on the pure path).
        memory_source_agent: Attribution name for profile/observation writes.
            Async sub-agent factories pass their deployed agent name here.
        allowed_tools: Optional exact tool boundary for a deployed specialist.
            The async factory derives this from the same resolved YAML
            capability bundles used by the synchronous sub-agent.
        skills_backend: Backend (or lazy backend factory) to mount skills on.
            It is wrapped in ``ScopedSkillsBackend`` so only ``skill_sources``
            are discoverable.
        skill_sources: ``/skills/<name>`` sources this agent may load.  The
            middleware itself is built over the aggregate root
            (``SKILLS_ROOT_SOURCE``) with the list applied as an allowlist.
    """
    from .middleware import (
        AutomaticExperimentTerminalGuardMiddleware,
        ClosedLoopOrchestrationGuardMiddleware,
        ConfigurableModelMiddleware,
        ContextOverflowMapperMiddleware,
        ContractToolAllowlistMiddleware,
        FileToolArgumentsMiddleware,
        ModelFallbackMiddleware,
        QwenToolCompatibilityMiddleware,
        ResearchReviewDriver,
        ResearchRouterMiddleware,
        SkillReceiptMiddleware,
        TaskCancellationMiddleware,
        TaskWorkspaceMiddleware,
        ToolErrorHandlerMiddleware,
        VirtualPathCodeGuardMiddleware,
        create_code_interpreter_middleware,
        create_context_editing_middleware,
        create_knowledge_context_middleware,
        create_memory_lifecycle_middleware,
        create_memory_middleware,
        create_runtime_context_middleware,
        create_scheduler_middleware,
        create_tool_selector_middleware,
        default_memory_scheduler,
        load_fallback_chain,
    )
    from .middleware.run_progress import RunProgressMiddleware

    cfg = cfg if cfg is not None else _ensure_config()
    if cfg.model_fallbacks:
        load_fallback_chain(cfg.model_fallbacks)
    model = chat_model if chat_model is not None else _ensure_chat_model()
    memory_dir = str(_paths_mod.MEMORIES_DIR)
    source_type = (
        MemorySourceType.SUBAGENT if for_async_subagent else MemorySourceType.TURN
    )
    memory_controls = MemoryControls.from_config(cfg)
    memory_scheduler = default_memory_scheduler()
    worker_target = (
        MemoryObservationTarget.SUBAGENT_WORKER
        if for_async_subagent
        else MemoryObservationTarget.TURN_WORKER
    )
    # ``ConfigurableModelMiddleware`` is placed first so it wraps
    # ``ModelFallbackMiddleware``: a configurable.model override sets the
    # PRIMARY model only, leaving the fallback chain free to try its own
    # alternatives instead of re-overriding every retry to the same model.
    memory_middleware = create_memory_middleware(
        memory_dir,
        workspace_dir=workspace_dir,
        source_type=source_type,
        source_agent=memory_source_agent,
        enable_profile_memory=memory_controls.profile_enabled,
        enable_observation_memory=memory_controls.observations_enabled,
        enable_observation_tool=memory_controls.observation_tool_enabled(
            MemoryObservationTarget.AGENT
        ),
        memory_scheduler=memory_scheduler,
    )
    # Main-agent tool selection may use the auxiliary model; async sub-agents
    # keep the main model (they do real work, not a one-off helper call).
    # context_editing stays on the main model — its model only sizes the
    # context-window trigger for the main agent's own history.
    if for_async_subagent:
        tool_selector_model = model
    elif chat_model is None:
        tool_selector_model = _ensure_auxiliary_chat_model()
    else:
        aux_model = cfg.auxiliary_model or cfg.model
        aux_provider = cfg.auxiliary_provider or cfg.provider
        if (aux_model, aux_provider) == (cfg.model, cfg.provider):
            tool_selector_model = model
        else:
            from .llm import get_chat_model

            tool_selector_model = get_chat_model(model=aux_model, provider=aux_provider)
    mw = [
        RunProgressMiddleware(),
        TaskWorkspaceMiddleware(workspace_dir, backend_factory=backend_factory),
        *_call_limit_middleware(
            cfg,
            subagent=for_async_subagent,
            model_limit_override=model_call_limit_override,
        ),
    ]
    if skills_backend is not None and skill_sources:
        # DeepAgents normally prepends SkillsMiddleware ahead of every custom
        # middleware.  For a task-scoped synchronous backend factory that is
        # too early: the workspace/backend has not yet been prepared off the
        # ASGI event loop.  Suppress the built-in instance at graph creation
        # and place the equivalent middleware immediately after preparation.
        from deepagents.middleware.skills import SkillsMiddleware

        from .subagents.skill_registry import skill_receipt_for_sources

        # Keep a model-visible and machine-readable receipt next to the
        # on-demand Skills middleware. This proves which role-scoped sources
        # were resolved, instead of relying on the model to self-report them.
        mw.append(
            SkillReceiptMiddleware(
                skill_receipt_for_sources(memory_source_agent, skill_sources)
            )
        )
        mw.append(
            SkillsMiddleware(
                # One source per skill loads NOTHING: deepagents treats every
                # source as a directory *containing* skill dirs.  Use the
                # aggregate root and keep the per-agent allowlist inside the
                # backend view instead.
                backend=_scoped_skills_backend(skills_backend, skill_sources),
                sources=[SKILLS_ROOT_SOURCE],
            )
        )
    mw.extend(
        [
            TaskCancellationMiddleware(),
            *(
                [AutomaticExperimentTerminalGuardMiddleware()]
                if for_async_subagent and memory_source_agent == "solar-experiment"
                else []
            ),
            FileToolArgumentsMiddleware(),
            VirtualPathCodeGuardMiddleware(),
            *(
                [ResearchRouterMiddleware(model=model)]
                if not for_async_subagent
                else []
            ),
            *([ResearchReviewDriver()] if not for_async_subagent else []),
            *(
                [ClosedLoopOrchestrationGuardMiddleware()]
                if not for_async_subagent
                else []
            ),
            ConfigurableModelMiddleware(),
            create_context_editing_middleware(model),
            ModelFallbackMiddleware(),
            ContextOverflowMapperMiddleware(),
            ToolErrorHandlerMiddleware(),
            *create_tool_selector_middleware(
                model=tool_selector_model,
                track_stream_selection=not for_async_subagent,
            ),
            # Interpreter prompt must land before runtime/memory context, so this
            # middleware sits ahead of runtime_context in the stack.
            create_code_interpreter_middleware(
                timeout=cfg.code_interpreter_timeout,
                max_result_chars=cfg.code_interpreter_max_result_chars,
            ),
        ]
    )
    if cfg.enable_scheduler and not for_async_subagent:
        mw.append(create_scheduler_middleware())
    mw.append(create_runtime_context_middleware(workspace_dir=workspace_dir))
    # ``growth=True`` only on the main agent: it owns the throttled background
    # Wiki maintenance sweep. Sub-agents get the inject-only instance above.
    mw.append(create_knowledge_context_middleware(growth=not for_async_subagent))
    if memory_controls.memory_enabled:
        mw.append(memory_middleware)
    if memory_controls.worker_needed(worker_target):
        mw.append(
            create_memory_lifecycle_middleware(
                memory_dir,
                workspace_dir=workspace_dir,
                project_id=memory_middleware.project_id,
                source_type=source_type,
                source_agent=memory_source_agent,
                memory_scheduler=memory_scheduler,
            )
        )

    if cfg.enable_ask_user and not cfg.auto_mode and not for_async_subagent:
        from .middleware.ask_user import AskUserMiddleware

        mw.insert(0, AskUserMiddleware())

    # Background-process tools (run_in_background / check_process / stop_process /
    # list_processes) — main agent only. Async sub-agents run on langgraph-dev and
    # must not spawn local OS processes.
    if not for_async_subagent:
        from .middleware.background import BackgroundExecutionMiddleware

        mw.append(BackgroundExecutionMiddleware())

    if allowed_tools is not None:
        # Async specialists are root graphs, so apply the same hard boundary
        # that inline specialist specs receive in _inject_subagent_middleware.
        mw.append(ContractToolAllowlistMiddleware(allowed_tools))

    if not for_async_subagent:
        from .middleware.flare_forecast import FlareForecastMiddleware

        mw.append(FlareForecastMiddleware())

    # Keep this last: Qwen must validate the exact tool set that survives all
    # registries, middleware injection, selection, and specialist allowlists.
    mw.append(QwenToolCompatibilityMiddleware(default_model=cfg.model))

    return mw


def __getattr__(name: str):
    # Backward compat for module-level names
    if name == "chat_model":
        return _ensure_chat_model()
    if name == "SYSTEM_PROMPT":
        return _configured_system_prompt(_ensure_config())
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
