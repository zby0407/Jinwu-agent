"""Runtime-independent types shared by background-run consumers."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import TYPE_CHECKING, TypedDict

if TYPE_CHECKING:
    from langgraph_sdk.schema import Config, Input


class BackgroundRunPayload(TypedDict):
    """Payload description shared by background-run producers."""

    assistant_id: str
    input: Input
    metadata: dict[str, str]
    config: Config


@dataclass(frozen=True)
class BackgroundRun:
    """Identifiers for a submitted background run."""

    name: str
    url: str
    graph_id: str
    thread_id: str
    run_id: str
    assistant_id: str
    metadata: Mapping[str, str]


BackgroundRunPayloadBuilder = Callable[[str], BackgroundRunPayload]


@dataclass(frozen=True)
class BackgroundRunRequest:
    """Description of one on-demand background run."""

    graph_id: str
    run_payload: BackgroundRunPayloadBuilder
    thread_metadata: Mapping[str, str] | None = None
    url: str | None = None
    headers: Mapping[str, str] | None = None
    name: str = "background run"


@dataclass(frozen=True)
class BackgroundRunHooks:
    """Lifecycle hooks for caller-specific accounting."""

    on_before_run: Callable[[str], None] | None = None
    on_started: Callable[[BackgroundRun], None] | None = None
    on_finished: Callable[[BackgroundRun], None] | None = None
    on_aborted: Callable[[BackgroundRun], None] | None = None
    on_status_unknown: Callable[[BackgroundRun], None] | None = None
    on_watcher_start_failed: Callable[[BackgroundRun], None] | None = None


DEFAULT_BACKGROUND_RUN_TERMINAL_STATUSES = frozenset(
    {"success", "error", "timeout", "interrupted"}
)
DEFAULT_BACKGROUND_RUN_POLL_INTERVAL_SECONDS = 1.0
DEFAULT_BACKGROUND_RUN_MAX_POLL_FAILURES = 3


@dataclass(frozen=True)
class BackgroundRunWatcherConfig:
    """Polling behavior for a background run."""

    terminal_statuses: frozenset[str] = DEFAULT_BACKGROUND_RUN_TERMINAL_STATUSES
    poll_interval_seconds: float = DEFAULT_BACKGROUND_RUN_POLL_INTERVAL_SECONDS
    max_poll_failures: int = DEFAULT_BACKGROUND_RUN_MAX_POLL_FAILURES
    delete_thread_on_finish: bool = True
