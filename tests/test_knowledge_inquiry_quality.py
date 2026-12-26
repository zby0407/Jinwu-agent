"""Independent, offline checks for inquiry provenance and request binding."""

import pytest

from knowledge_base import inquiries
from knowledge_base.store import KnowledgeStore


QUESTION = "Do coronal loop damping times differ between long and short loops?"
GAP = dict(question=QUESTION, prior="No difference.", focus="coronal loop damping")


@pytest.fixture
def store(tmp_path):
    with KnowledgeStore(tmp_path / "local.db", export_dir=tmp_path / "export") as kb:
        yield kb


@pytest.fixture
def assessment(store):
    readings = []
    for name, quote in (
        ("short", "Only one short loop was measured."),
        ("long", "We examined one long loop."),
    ):
        source = store.upsert_lit_source(
            dict(
                source_id=f"fixture:{name}",
                title=f"Coronal loop damping in the {name} sample",
                source_version="v1",
                abstract=quote,
            )
        )
        readings.append(
            dict(
                source_id=source["source_id"],
                revision=source["revision"],
                quote=quote,
                relation="supports",
                scope=f"{name} loop",
                quality="abstract only",
                interpretation="Single case.",
            )
        )
    packet = inquiries.inquire(
        store, turn_key="first", network=False, research_question=QUESTION, **GAP
    )
    return dict(
        turn_key="first",
        round_id=packet["round_id"],
        readings=readings,
        comparison="Separate observations.",
        judgment="No population estimate.",
        next_check="Inspect the raw records.",
        resolution="Restrict the comparison to the observed pair.",
    )


@pytest.mark.parametrize(
    "key",
    [
        "scope",
        "quality",
        "interpretation",
        "comparison",
        "judgment",
        "resolution",
        "next_check",
        "follow_up",
    ],
)
def test_uncited_number_cannot_close_or_reenter_context(store, assessment, key):
    if key == "follow_up":
        assessment["resolution"] = ""
    target = (
        assessment["readings"][0] if key in assessment["readings"][0] else assessment
    )
    target[key] = "Exact agreement in 500 loops."
    with pytest.raises(ValueError, match="原引"):
        inquiries.compare(store, **assessment)
    [check] = inquiries.inquiry_constraints(store, QUESTION)
    assert check["inquiry_status"] == "open"
    assert "500" not in check["text"]
    assert not store._conn.execute(
        "SELECT 1 FROM lit_inquiry_rounds WHERE assessment IS NOT NULL"
    ).fetchone()


def test_readings_cannot_borrow_numbers_from_other_quotes():
    assessment = {
        "readings": [
            dict(quote="1500 loops.", scope="500 loops", quality="", interpretation=""),
            dict(quote="500 loops.", scope="", quality="", interpretation=""),
        ],
        "comparison": "500 vs 1500",
    }
    assert not inquiries._numbers_grounded(assessment)
    assessment["readings"][0]["scope"] = "1500 loops"
    assert inquiries._numbers_grounded(assessment)


def test_legacy_unsupported_closure_reopens_without_replaying_it(store, assessment):
    assert inquiries.compare(store, **assessment)["status"] == "closed"
    [check] = inquiries.inquiry_constraints(store, QUESTION)
    assert check["text"].index("摘要原引") < check["text"].index("待核解释")
    assert "暂定综合（非原引）" in check["text"]
    with store._conn:
        store._conn.execute(
            "UPDATE lit_inquiry_rounds SET assessment=json_set(assessment, '$.resolution', 'All 500 agree.')"
        )
    [check] = inquiries.inquiry_constraints(store, QUESTION)
    assert check["inquiry_status"] == "reopen"
    assert "500" not in check["text"]
    packet = inquiries.inquire(
        store, turn_key="again", network=False, research_question=QUESTION, **GAP
    )
    assert packet["previous"]["status"] == "reopen"
    assert "500" not in str(packet["previous"])


@pytest.mark.parametrize(
    "request_text",
    [
        "如何给植物叶片延时摄影做白平衡？",
        "Is magnetic flux a predictor of solar wind density?",
        "别用之前的太阳风磁通量加速实验，单独谈谈光球颗粒的尺度怎么测。",
        "Do not discuss solar wind acceleration by magnetic flux. How do I photograph a leaf?",
    ],
)
def test_unrelated_question_cannot_create_or_reuse_binding(store, request_text):
    question = "Does magnetic flux accelerate solar wind?"
    gap = dict(question=question, prior="Not established.", focus="magnetic flux")
    with pytest.raises(ValueError, match="当前请求"):
        inquiries.inquire(
            store, turn_key="turn", network=False, research_question=request_text, **gap
        )
    assert not store._conn.execute("SELECT 1 FROM lit_inquiries").fetchone()
    packet = inquiries.inquire(
        store, turn_key="turn", network=False, research_question=question, **gap
    )
    with store._conn:
        store._conn.execute(
            "INSERT INTO lit_inquiry_bindings VALUES (?,?, '[]')",
            (inquiries._request_key(request_text), packet["inquiry_id"]),
        )
    assert not inquiries.inquiry_constraints(store, request_text)
    assert inquiries.inquiry_constraints(store, question)
