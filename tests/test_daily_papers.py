import asyncio
import json
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from unittest.mock import Mock

import pytest
from starlette.applications import Starlette
from starlette.testclient import TestClient

from jw import daily_papers as daily
from jw import daily_paper_sources as sources
from jw.http_api import cron_api, daily_papers_api, knowledge_api

API = "/api/daily-papers"


def paper(key="1"):
    return {
        "id": f"doi:10.1111/{key}",
        "source_id": f"doi:10.1111/{key}",
        "title": f"Solar activity {key}",
        "journal": "Solar Physics",
        "doi": f"10.1111/{key}",
        "url": f"https://example.org/{key}",
        "published": "2026-10-01",
        "authors": [],
        "provider": "openalex",
    }


@pytest.fixture(autouse=True)
def clock(tmp_path, monkeypatch):
    monkeypatch.setenv("JW_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("JW_KB_EXPORT_DIR", str(tmp_path / "kb"))
    monkeypatch.setenv("JW_DAILY_PAPERS_SCHEDULER", "1")
    monkeypatch.setattr(
        cron_api, "_notifications_path", lambda: tmp_path / "messages.json"
    )
    monkeypatch.setattr(
        knowledge_api,
        "_run_growth_cycle",
        Mock(return_value={"status": "ok", "result": {"jobs": []}}),
    )
    monkeypatch.setattr(
        daily, "collect_papers", Mock(return_value=([paper()], ["openalex"], []))
    )

    def at(iso):
        moment = datetime.fromisoformat(iso).astimezone(daily.BEIJING)
        monkeypatch.setattr(daily, "now", lambda: moment)

    at("2026-10-02T01:00:00Z")
    return at


@pytest.fixture
def client():
    with TestClient(Starlette(routes=daily_papers_api.DAILY_PAPERS_ROUTES)) as c:
        yield c


def tick():
    return daily.refresh({}, automatic=True)


def test_http_preferences_feed_manual_and_catchup_without_source_substitution(
    client, clock, monkeypatch
):
    monkeypatch.setattr(daily, "collect_papers", sources.collect_papers)
    calls = []

    def fetch(endpoint, params, timeout):
        calls.append(params)
        assert endpoint == "works"
        return [
            {
                "id": f"https://openalex.org/W{number}",
                "display_name": f"Solar study {number}",
                "publication_date": "2026-10-01",
                "primary_location": {"source": {"id": journal, "display_name": name}},
            }
            for number, journal, name in [
                (1, "S1", "Solar Physics"),
                (2, "S2", "Nature"),
                (3, "S3", "Unrelated"),
            ]
        ]

    monkeypatch.setattr(sources, "_openalex", fetch)
    patch = {"topics": ["solar"], "journals": ["S1", "S2"], "days": 7, "limit": 1}
    assert client.put(API + "/preferences", json=patch).status_code == 200
    assert tick()["issue"]["papers"][0]["journal"] == "Solar Physics"
    assert (
        client.post(API + "/refresh", json={}).json()["record"]["papers"][0]["journal"]
        == "Nature"
    )
    clock("2026-10-04T04:00:00Z")
    result = tick()
    assert result["record"]["trigger"] == "catchup"
    assert result["record"]["status"] == "empty"
    assert len(calls) == 3
    assert all(
        call["filter"].startswith("primary_location.source.id:S1|S2,") for call in calls
    )
    with knowledge_api.KnowledgeStore() as store:
        assert store.get_lit_source("openalex:W1")["title"] == "Solar study 1"
        assert store.get_lit_source("openalex:W2")["title"] == "Solar study 2"
        assert not store.get_lit_source("openalex:W3")
    assert len(cron_api._load_workbench_notifications()) == 2


def test_beijing_schedule_restarts_and_catchup(clock, client):
    clock("2026-10-02T00:59:59Z")
    assert tick() is None
    assert client.get(API).json()["next_run"] == "2026-10-02T01:00:00Z"
    clock("2026-10-02T01:00:20Z")
    first = tick()
    assert first["record"]["trigger"] == "scheduled"
    assert first["record"]["status"] == "success"
    assert first["next_run"] == "2026-10-03T01:00:00Z"
    assert tick() is None
    clock("2026-10-06T15:59:59Z")
    daily.collect_papers.return_value = ([], ["openalex"], [])
    last = tick()
    assert last["record"]["trigger"] == "catchup"
    assert last["record"]["status"] == "empty"
    assert last["issues"] == first["issues"]
    assert tick() is None
    clock("2026-10-06T16:00:00Z")
    assert tick() is None
    assert len(daily.load()["records"]) == 2
    assert daily.collect_papers.call_count == 2
    assert knowledge_api._run_growth_cycle.call_count == 1
    messages = cron_api._load_workbench_notifications()
    assert messages == cron_api._load_workbench_notifications()
    assert len(messages) == 2
    assert first["record"]["id"] in messages[1]["runId"]
    assert paper()["title"] in messages[1]["feedback"]


def test_preferences_after_restart_and_manual_before_and_after_due(clock, client):
    prefs = {
        "topics": [],
        "journals": ["Solar Physics", "S123"],
        "enabled": False,
        "time": "00:15",
        "limit": 5,
        "exclude": ["review"],
        "days": 30,
        "deduplicate": False,
    }
    assert client.put(API + "/preferences", json=prefs).json()["next_run"] is None
    assert tick() is None
    clock("2026-10-02T16:14:00Z")
    saved = client.put(API + "/preferences", json={"enabled": True}).json()
    assert saved["next_run"] == "2026-10-02T16:15:00Z"
    assert daily.load()["preferences"] == saved["preferences"]
    result = client.post(API + "/refresh", json={}).json()
    assert result["issue"]["id"] == "2026-10-03"
    assert result["record"]["trigger"] == "manual"
    assert result["next_run"] == saved["next_run"]
    clock("2026-10-02T16:15:00Z")
    daily.collect_papers.return_value = ([paper("2")], ["openalex"], [])
    result = client.post(API + "/refresh", json={}).json()
    assert tick() is None
    assert len(result["records"]) == 2
    assert result["record"]["papers"][0]["id"] == paper("2")["id"]
    assert len(result["issue"]["papers"]) == 2
    assert result["record"]["preferences"] == saved["preferences"]
    assert daily.collect_papers.call_args.args[2] == daily.paper_keys(paper())
    assert cron_api._load_workbench_notifications() == []
    clock("2026-10-03T16:15:00Z")
    assert tick()["record"]["preferences"] == saved["preferences"]
    assert daily.collect_papers.call_args.args[2] == set()
    assert knowledge_api._run_growth_cycle.call_count == 2


def test_failures_retry_old_filters_no_inbox_duplication(client):
    daily.update_preferences({"journals": ["Solar Physics"]})
    daily.collect_papers.return_value = ([], ["openalex"], ["OpenAlex 超时"])
    failed = tick()["record"]
    assert failed["status"] == "failed"
    assert tick() is None
    daily.update_preferences({"journals": ["Nature"]})
    daily.collect_papers.return_value = ([paper()], ["openalex"], ["部分期刊不可用"])
    result = client.post(API + "/refresh", json={"retry_id": failed["id"]}).json()
    assert result["record"]["preferences"] == failed["preferences"]
    assert result["preferences"]["journals"] == ["Nature"]
    assert result["record"]["status"] == "partial"
    assert result["record"]["count"] == 1
    assert result["records"][1] == failed
    (message,) = cron_api._load_workbench_notifications()
    assert message["status"] == "failed"
    assert message["feedback"] == "OpenAlex 超时"
    client.delete(API + "/issues/2026-10-02")
    state = client.get(API).json()
    assert state["issues"] == []
    assert state["records"] == result["records"]


def test_migration_history_translation_and_dedup(client, monkeypatch):
    old = {
        "id": "2026-10-01",
        "date": "2026-10-01",
        "papers": [paper()],
        "fetched_at": "2026-10-01T16:10:00Z",
    }
    daily.save(
        {"preferences": {"topics": ["sun"], "limit": 6, "query": ""}, "issues": [old]}
    )
    state = client.get(API).json()
    assert state["records"] == []
    brief = state["issues"][0]["brief"]
    assert brief["status"] == "insufficient"
    assert state["issues"] == [old | {"brief": brief}]
    assert daily.load()["issues"] == [old]
    assert state["preferences"]["limit"] == 6
    assert state["preferences"]["time"] == "09:00"
    daily.collect_papers.return_value = ([paper("3")], ["openalex"], [])
    assert tick()["issues"][1] == state["issues"][0]
    assert daily.collect_papers.call_args.args[2] == daily.paper_keys(paper())
    monkeypatch.setattr(daily_papers_api, "_translate_to_zh", lambda text: "太阳")
    assert (
        client.post(
            API + "/translate",
            json={"issue_id": old["id"], "paper_id": paper()["id"], "title": "Sun"},
        ).status_code
        == 200
    )
    assert daily.load()["issues"][1]["papers"][0]["title_zh"] == "太阳"
    assert len(daily.load()["records"]) == 1


@pytest.fixture
def brief_request(client, monkeypatch):
    model = Mock()
    monkeypatch.setattr("jw.llm.models.get_chat_model", model)
    monkeypatch.setenv("JW_AUXILIARY_MODEL", "editor")
    pick = {
        "paper": 2,
        "finding": "两次脉冲相隔约三分钟。",
        "reason": "可对比两次脉冲的间隔。",
        "evidence": "Pulses were about three minutes apart.",
    }
    model.return_value.invoke.return_value.text = json.dumps(
        {"summary": "本期关注脉冲间隔。", "picks": [pick]}
    )
    daily.save(
        {
            "issues": [
                {
                    "id": "a",
                    "ai_brief": "旧统计",
                    "papers": [
                        paper() | {"abstract": sources.MISSING_ABSTRACT},
                        paper("2") | {"abstract": pick["evidence"]},
                    ],
                },
                {"id": "b", "papers": [paper("3") | {"abstract": "Other day"}]},
            ]
        }
    )
    issue = client.get(API).json()["issues"][0]
    assert issue["brief"]["status"] == "pending"
    model.assert_not_called()
    return model, {"issue_id": "a", "key": issue["brief"]["key"]}


def test_brief_uses_only_stored_abstracts_and_survives_concurrent_readers(
    client, brief_request
):
    model, body = brief_request
    started, resume = threading.Event(), threading.Event()

    def invoke(messages):
        started.set()
        assert resume.wait(5)
        return model.return_value.invoke.return_value

    model.return_value.invoke.side_effect = invoke
    with ThreadPoolExecutor() as pool:
        first = pool.submit(
            client.post, API + "/brief", json=body | {"papers": [paper("injected")]}
        )
        try:
            assert started.wait(5)
            second = pool.submit(client.post, API + "/brief", json=body)
            assert client.put(API + "/preferences", json={"topics": ["new"]}).is_success
        finally:
            resume.set()
        result = first.result().json()
        assert result == second.result().json()
    assert result["status"] == "generated" and result["abstract_count"] == 1
    assert result["picks"][0]["paper_id"] == paper("2")["id"]
    assert model.call_args.kwargs["model"] == "editor"
    assert model.return_value.invoke.call_count == 1
    prompt = model.return_value.invoke.call_args.args[0][1][1]
    assert "Pulses were" in prompt
    assert not any(
        s in prompt for s in ("injected", "Other day", "旧统计", paper()["title"])
    )
    state = daily.load()
    assert state["preferences"]["topics"] == ["new"] and state["records"] == []
    assert state["issues"][0]["brief"] == result
    state["issues"][0]["papers"][1]["title_zh"] = "译文"
    daily.save(state)
    assert client.get(API).json()["issues"][0]["brief"] == result
    state["issues"][0]["papers"][1]["abstract"] = "Corrected abstract."
    daily.save(state)
    assert client.get(API).json()["issues"][0]["brief"]["status"] == "pending"
    assert client.post(API + "/brief", json=body).json()["status"] == "stale"
    daily.collect_papers.assert_not_called()


def test_brief_drops_late_results_and_skips_missing_abstracts(client, brief_request):
    model, body = brief_request

    def replace_batch(messages):
        state = daily.load()
        state["issues"][0]["papers"][1]["abstract"] = "  "
        daily.save(state)
        return model.return_value.invoke.return_value

    model.return_value.invoke.side_effect = replace_batch
    assert client.post(API + "/brief", json=body).json()["status"] == "stale"
    assert "brief" not in daily.load()["issues"][0]
    brief = client.get(API).json()["issues"][0]["brief"]
    assert brief["status"] == "insufficient"
    assert (
        client.post(
            API + "/brief", json=body | {"key": brief["key"], "retry": True}
        ).json()
        == brief
    )
    assert model.return_value.invoke.call_count == 1


@pytest.mark.parametrize(
    "invalid", [{"paper": 1}, {"paper": 9}, {"evidence": "Invented result"}]
)
def test_brief_rejects_ungrounded_picks_and_retries_only_on_request(
    client, brief_request, invalid
):
    model, body = brief_request
    valid = model.return_value.invoke.return_value.text
    bad = json.loads(valid)
    bad["picks"][0].update(invalid)
    model.return_value.invoke.return_value.text = json.dumps(bad)
    result = client.post(API + "/brief", json=body).json()
    assert result["status"] == "failed" and "picks" not in result
    assert client.post(API + "/brief", json=body).json() == result
    assert model.return_value.invoke.call_count == 1
    model.side_effect = ValueError("secret")
    retry = body | {"retry": True}
    assert client.post(API + "/brief", json=retry).json()["status"] == "unavailable"
    assert "secret" not in client.get(API).text
    model.side_effect = None
    model.return_value.invoke.return_value.text = valid
    assert client.post(API + "/brief", json=retry).json()["status"] == "generated"


def test_legacy_large_preferences_and_history_limits(client):
    topics = [f"topic {n}" for n in range(21)]
    daily.save(
        {
            "preferences": {"topics": topics, "query": "q" * 501},
            "issues": [{"id": str(i), "papers": []} for i in range(30)],
            "records": [{"id": str(i), "status": "empty"} for i in range(100)],
        }
    )
    assert client.get(API).json()["preferences"]["topics"] == topics
    result = tick()
    assert len(result["issues"]) == 30
    assert len(result["records"]) == 100
    assert result["issues"][-1]["id"] == "28"
    assert result["records"][-1]["id"] == "98"


def test_concurrent_claim_does_not_overwrite_new_settings(client):
    started = threading.Event()
    resume = threading.Event()

    def fetch(*args):
        started.set()
        assert resume.wait(5)
        return [paper()], ["openalex"], []

    daily.collect_papers.side_effect = fetch
    with ThreadPoolExecutor() as pool:
        job = pool.submit(tick)
        try:
            assert started.wait(5)
            assert client.get(API).json()["running"]
            assert tick() is None
            assert client.post(API + "/refresh", json={}).status_code == 409
            assert (
                client.put(API + "/preferences", json={"topics": ["new"]}).status_code
                == 200
            )
        finally:
            resume.set()
        result = job.result()
    assert result["preferences"]["topics"] == ["new"]
    assert result["record"]["preferences"] == daily.DEFAULTS
    assert len(result["records"]) == 1
    assert not result["running"]


def test_crashed_claim_is_not_replayed():
    daily._begin({}, True)
    assert tick() is None
    assert daily.load()["records"][0]["status"] == "failed"
    daily.collect_papers.assert_not_called()


def test_kb_write_failure_retries_without_double_delivery(client, monkeypatch):
    with monkeypatch.context() as m:
        m.setattr(
            knowledge_api, "KnowledgeStore", Mock(side_effect=RuntimeError("secret"))
        )
        result = tick()
    assert result["record"]["status"] == "partial"
    assert "secret" not in json.dumps(result)
    daily.collect_papers.return_value = ([], ["openalex"], [])
    result = client.post(
        API + "/refresh", json={"retry_id": result["record"]["id"]}
    ).json()
    assert result["kb_sync"]["synced"] == 1
    assert result["record"]["count"] == 0
    assert len(result["issues"][0]["papers"]) == 1
    knowledge_api._run_growth_cycle.assert_called_once()


@pytest.mark.parametrize(
    "bad",
    [
        {"time": "24:00"},
        {"enabled": "no"},
        {"limit": 0},
        {"limit": True},
        {"days": 45},
        {"journals": [None]},
        {"journals": [" "]},
        {"exclude": "foo"},
        {"topics": []},
        {"trigger": "scheduled"},
        {"retry_id": "unknown"},
        {"store_path": "other"},
        [],
    ],
)
def test_client_cannot_forge_trigger_path_or_bad_filters(client, bad):
    assert client.post(API + "/refresh", json=bad).status_code == 400
    daily.collect_papers.assert_not_called()
    assert not daily.store_path().exists()


def test_store_isolation_and_corruption_fail_closed(client, tmp_path, monkeypatch):
    tick()
    monkeypatch.setenv("JW_DATA_DIR", str(tmp_path / "other"))
    assert client.get(API).json()["records"] == []
    assert not cron_api._load_workbench_notifications()
    daily.store_path().parent.mkdir()
    daily.store_path().write_text("bad json")
    assert client.post(API + "/refresh", json={}).status_code == 503
    assert daily.store_path().read_text() == "bad json"
    assert (
        client.post(
            API + "/refresh",
            headers={"origin": "https://example.org", "content-type": "text/plain"},
            content="{}",
        ).status_code
        == 415
    )


async def test_scheduler_lifecycle_uses_opt_in_and_cancels(monkeypatch):
    monkeypatch.delenv("JW_DAILY_PAPERS_SCHEDULER")
    assert not daily.scheduler_enabled()
    assert tick() is None
    monkeypatch.setenv("JW_DAILY_PAPERS_SCHEDULER", "1")
    loop = asyncio.get_running_loop()
    called = asyncio.Event()

    def fake(body, *, automatic):
        assert body == {} and automatic
        loop.call_soon_threadsafe(called.set)

    monkeypatch.setattr(daily, "refresh", fake)
    task = asyncio.create_task(daily.run_scheduler())
    try:
        await asyncio.wait_for(called.wait(), 3)
    finally:
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
