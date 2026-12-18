"""Knowledge base (LLM Wiki) subsystem — P1 knowledge foundation + P2
literature pipeline and grounding gates.

Pure-standard-library core: SQLite storage (``store``), entry contracts and
the lifecycle state machine (``contracts``), business logic (``service``),
CJK-aware FTS5 preparation (``fts``), markdown export/import (``export``),
and the OpenAlex/arXiv literature pipeline with the distill quote-grounding
contract (``literature``). The LangChain tool wrappers live in
``jw/tools/knowledge_base.py``.
"""

from .benchmarks import (
    audit_claim_against_benchmarks,
    load_benchmark_registry,
    lookup_benchmarks,
)
from .contracts import (
    ALLOWED_TRANSITIONS,
    CONFIDENCE_LEVELS,
    CONTENT_FIELDS,
    ENTRY_TYPES,
    SOURCE_TYPES,
    STATUSES,
    ContractError,
    check_status_transition,
    quote_is_grounded,
    validate_content,
    validate_distill_content,
    validate_entry,
)
from .literature import (
    build_literature_task_bundle,
    default_literature_dir,
    distill_literature,
    fetch_literature,
    read_literature_task_bundle,
    record_literature_entry_impact,
    search_literature,
)
from .probes import (
    check_counterexample,
    run_benchmark_suite,
    run_probe_self_test,
    run_verifier_probe,
)
from .service import (
    caliber_log,
    conflicts,
    deprecate,
    grounding_warnings,
    import_markdown,
    promote,
    propose,
    propose_literature_patch,
    read,
    record_caliber_change,
    record_reproduction,
    search,
    usage_log,
)
from .store import KnowledgeStore, default_db_path, default_export_dir

__all__ = [
    "ALLOWED_TRANSITIONS",
    "CONFIDENCE_LEVELS",
    "CONTENT_FIELDS",
    "ENTRY_TYPES",
    "SOURCE_TYPES",
    "STATUSES",
    "ContractError",
    "KnowledgeStore",
    "audit_claim_against_benchmarks",
    "build_literature_task_bundle",
    "caliber_log",
    "check_counterexample",
    "check_status_transition",
    "conflicts",
    "default_db_path",
    "default_export_dir",
    "default_literature_dir",
    "deprecate",
    "distill_literature",
    "fetch_literature",
    "grounding_warnings",
    "import_markdown",
    "load_benchmark_registry",
    "lookup_benchmarks",
    "promote",
    "propose",
    "propose_literature_patch",
    "quote_is_grounded",
    "read",
    "read_literature_task_bundle",
    "run_benchmark_suite",
    "run_probe_self_test",
    "run_verifier_probe",
    "record_caliber_change",
    "record_literature_entry_impact",
    "record_reproduction",
    "search",
    "search_literature",
    "usage_log",
    "validate_content",
    "validate_distill_content",
    "validate_entry",
]
