"""Tests for the canonical typed research orchestration control plane."""

from jw.orchestration import ResearchAction, ResearchOrchestrator
from jw.orchestration.review_store import ResearchReviewStore
from jw.research_review import ResearchReviewStore as CompatResearchReviewStore


def test_research_action_roundtrip_preserves_extension_fields():
    payload = {
        "kind": "producer",
        "stage": "planning",
        "producer": "solar-planner",
        "phase": "planning",
        "issues": [{"id": "issue-1"}],
    }

    action = ResearchAction.from_payload(payload)

    assert action.kind == "producer"
    assert action.stage == "planning"
    assert action.payload["issues"] == payload["issues"]
    assert action.as_payload() == payload


def test_orchestrator_exposes_typed_next_action(tmp_path):
    store = ResearchReviewStore(tmp_path, "orchestrator-test")
    orchestrator = ResearchOrchestrator(store)

    action = orchestrator.next_action()

    assert action.kind == "producer"
    assert action.stage == "planning"
    assert action.producer == "solar-planner"


def test_orchestrator_plan_describes_explicit_dependencies(tmp_path):
    orchestrator = ResearchOrchestrator(ResearchReviewStore(tmp_path, "plan-test"))

    plan = orchestrator.plan()

    assert plan.mode == "full_research"
    assert plan.stages[:3] == ("planning", "data", "hypothesis")
    assert plan.dependencies["hypothesis"] == ("planning", "data")
    assert plan.action.kind == "producer"


def test_legacy_research_review_import_points_at_canonical_store():
    assert CompatResearchReviewStore is ResearchReviewStore


def test_router_middleware_reexports_canonical_routing_policy():
    import jw.middleware.research_router as router
    import jw.orchestration.routing_policy as policy

    assert router._fallback_route is policy._fallback_route
    assert router._validated_route is policy._validated_route
    assert router._with_analysis_protocol is policy._with_analysis_protocol
    assert router._continuation_route is policy._continuation_route
