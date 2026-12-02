from __future__ import annotations

import json
from pathlib import Path

from knowledge_base.literature import load_literature_feeds
from jw.langgraph_dev.knowledge_api import create_custom_feed


def test_custom_feed_accepts_inspirehep_and_title_terms(
    tmp_path: Path, monkeypatch
) -> None:
    catalog = tmp_path / "literature_feeds.json"
    catalog.write_text(
        json.dumps(
            {
                "schema_version": "literature-feed-catalog-v1",
                "feeds": [],
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("JW_LITERATURE_FEEDS_PATH", str(catalog))

    created = create_custom_feed(
        {
            "id": "coronal_hole_streams",
            "title_zh": "日冕洞与高速流",
            "query": "coronal hole high speed stream solar wind",
            "providers": ["inspirehep", "arxiv"],
            "required_terms": ["solar"],
            "required_any_terms": ["coronal hole", "high speed stream"],
            "required_any_title_terms": ["coronal hole"],
            "lookback_years": 4,
            "limit": 20,
            "sort": "recent",
        }
    )

    assert created["custom"] is True
    assert created["providers"] == ["inspirehep", "arxiv"]
    assert created["required_any_title_terms"] == ["coronal hole"]
    loaded = load_literature_feeds(catalog)
    feed = loaded["feeds"][0]
    assert feed["required_terms"] == ["solar"]
    assert feed["required_any_terms"] == ["coronal hole", "high speed stream"]
    assert feed["required_any_title_terms"] == ["coronal hole"]
    assert feed["enabled"] is True
