"""Middleware package for JW.

Re-exports middleware classes and factory functions so that existing
``from jw.middleware import X`` imports continue to work.
"""

from .ask_user import (
    AskUserMiddleware,
    AskUserRequest,
    AskUserWidgetResult,
    Choice,
    Question,
)
from .automatic_experiment_terminal import (
    AutomaticExperimentTerminalGuardMiddleware,
)
from .closed_loop_orchestration import (
    ClosedLoopOrchestrationGuardMiddleware,
    closed_loop_receipts,
)
from .code_interpreter import create_code_interpreter_middleware
from .configurable_model import ConfigurableModelMiddleware
from .context_editing import (
    compute_context_editing_trigger,
    create_context_editing_middleware,
)
from .context_overflow import ContextOverflowMapperMiddleware
from .contract_tool_allowlist import ContractToolAllowlistMiddleware
from .file_tool_arguments import FileToolArgumentsMiddleware
from .memory import (
    JWMemoryMiddleware,
    create_memory_middleware,
)
from .memory_lifecycle import (
    JWMemoryLifecycleMiddleware,
    create_memory_lifecycle_middleware,
    default_memory_scheduler,
)
from .model_fallback import ModelFallbackMiddleware, load_fallback_chain
from .knowledge_context import (
    KnowledgeContextMiddleware,
    create_knowledge_context_middleware,
    growth_state,
    trigger_growth,
)
from .qwen_compat import (
    QwenToolCompatibilityMiddleware,
    QwenToolSchemaError,
    is_qwen_model,
    validate_qwen_tool_schema,
)
from jw.orchestration.review_driver import (
    ResearchReviewDriver,
    ResearchReviewOrchestrationMiddleware,
)
from .research_router import ResearchRouterMiddleware, ResearchRoutingState
from .runtime_context import RuntimeContextMiddleware, create_runtime_context_middleware
from .scheduler import (
    SchedulerMiddleware,
    create_scheduler_middleware,
)
from .skill_receipt import SkillReceiptMiddleware
from .task_cancellation import TaskCancellationMiddleware
from .task_workspace import TaskWorkspaceMiddleware
from .tool_error_handler import ToolErrorHandlerMiddleware
from .tool_selector import create_tool_selector_middleware
from .utils import configure_qwen_thinking, disable_thinking
from .virtual_path_code_guard import VirtualPathCodeGuardMiddleware

__all__ = [
    "AskUserMiddleware",
    "AskUserRequest",
    "AskUserWidgetResult",
    "AutomaticExperimentTerminalGuardMiddleware",
    "Choice",
    "ClosedLoopOrchestrationGuardMiddleware",
    "ConfigurableModelMiddleware",
    "ContextOverflowMapperMiddleware",
    "ContractToolAllowlistMiddleware",
    "FileToolArgumentsMiddleware",
    "JWMemoryLifecycleMiddleware",
    "JWMemoryMiddleware",
    "KnowledgeContextMiddleware",
    "ModelFallbackMiddleware",
    "Question",
    "QwenToolCompatibilityMiddleware",
    "QwenToolSchemaError",
    "ResearchReviewDriver",
    "ResearchReviewOrchestrationMiddleware",
    "ResearchRouterMiddleware",
    "ResearchRoutingState",
    "RuntimeContextMiddleware",
    "SchedulerMiddleware",
    "SkillReceiptMiddleware",
    "TaskCancellationMiddleware",
    "TaskWorkspaceMiddleware",
    "ToolErrorHandlerMiddleware",
    "VirtualPathCodeGuardMiddleware",
    "closed_loop_receipts",
    "compute_context_editing_trigger",
    "create_code_interpreter_middleware",
    "create_context_editing_middleware",
    "create_knowledge_context_middleware",
    "create_memory_lifecycle_middleware",
    "create_memory_middleware",
    "create_runtime_context_middleware",
    "create_scheduler_middleware",
    "create_tool_selector_middleware",
    "growth_state",
    "trigger_growth",
    "default_memory_scheduler",
    "disable_thinking",
    "configure_qwen_thinking",
    "is_qwen_model",
    "load_fallback_chain",
    "validate_qwen_tool_schema",
]
