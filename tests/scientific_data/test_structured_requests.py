import json
from pathlib import Path

import pytest

from jw.codex_runtime.mcp_bridge import jw_specialist_tool_call, jw_subagent_spec
from jw.tools import scientific_data as tools
from jw.workspaces import ensure_thread_workspace

REQUEST = {
    "research_goal": "Observed supernova light curves",
    "domain": "snia_light_curve",
    "observables": ["object", "time", "band", "apparent_magnitude"],
    "budget": {"max_fetches": 3, "max_retries": 0},
    "coverage_window": ["2005-01-01", "2006-01-01"],
}


def test_native_request_schema_is_structured():
    spec = json.loads(jw_subagent_spec("scientific-data"))
    args = {t["name"]: t["args"] for t in spec["tools"]}
    contract = args["sci_data_contract"]["request"]["anyOf"][0]["properties"]
    assert contract["budget"]["anyOf"][0]["type"] == "object"
    window = contract["coverage_window"]["anyOf"][0]
    assert window["minItems"] == window["maxItems"] == 2
    assert args["sci_data_acquire_only"]["urls"]["anyOf"][0]["type"] == "array"
    for tool in (
        "sci_data_plan",
        "sci_data_discover",
        "sci_data_acquire_only",
        "sci_data_run",
    ):
        assert {"request", "request_id"} <= args[tool].keys()
        assert not any(key.endswith("_json") for key in args[tool])


async def test_same_compiled_request_across_offline_steps(tmp_path, monkeypatch):
    workspace = Path(ensure_thread_workspace("offline", tmp_path).workspace)

    def no_network(*args, **kwargs):
        pytest.fail("offline request attempted a network connection")

    monkeypatch.setattr("socket.socket.connect", no_network)

    async def call(name, **kwargs):
        raw = await jw_specialist_tool_call(
            "scientific-data", name, kwargs, str(workspace)
        )
        result = json.loads(raw)
        assert result["status"] == "ok", result
        return result

    compiled = await call("sci_data_contract", request=REQUEST)
    ref = compiled["request_id"]
    legacy = await call("sci_data_contract", request_json=json.dumps(REQUEST))
    assert legacy["fingerprint"] == compiled["fingerprint"] == ref
    assert await call("sci_data_plan", request_id=ref) == await call(
        "sci_data_plan", request=REQUEST
    )
    url = "https://example.org/data.csv"
    await call("sci_data_discover", request_id=ref, extra_urls=[url])
    preview = await call("sci_data_acquire_only", request_id=ref, urls=[{"url": url}])
    assert preview["stats"]["fetch_budget"] == 3
    assert preview["stats"]["denied"] == 1
    data = workspace / "inputs" / "observations.csv"
    data.write_text("object,time,band,mag\nSN2005cf,53520.0,V,15.40\n")
    result = await call(
        "sci_data_run",
        request_id=ref,
        inputs=[str(data)],
        figures=[],
        extra_sources=[],
        column_overrides=[],
        entity_overrides=[],
        answers={},
        run_id="reuse",
    )
    assert result["summary"]["counts"]["records"] == 1
    assert (
        tools.load_ledger(
            tools.workspace_run_dir(workspace, "reuse") / "ledger.json"
        ).contract.fingerprint
        == ref
    )


@pytest.mark.parametrize(
    "change",
    [
        {"budget": "small"},
        {"budget": {"timeout_seconds": 0}},
        {"budget": {"max_fetches": -1}},
        {"coverage_window": "any"},
        {"coverage_window": ["2005"]},
    ],
)
async def test_invalid_request_is_not_saved(tmp_path, change):
    result = await jw_specialist_tool_call(
        "scientific-data",
        "sci_data_contract",
        {"request": {**REQUEST, **change}},
        str(tmp_path),
    )
    assert json.loads(result)["status"] == "error"
    assert not (tmp_path / "scientific_data").exists()


def test_request_id_is_local_and_verified(tmp_path, monkeypatch):
    a, b = tmp_path / "a", tmp_path / "b"
    monkeypatch.setattr(tools, "_workspace", lambda _: a)
    ref = json.loads(tools.sci_data_contract.invoke({"request": REQUEST}))["request_id"]

    def rejected(**params):
        assert json.loads(tools.sci_data_plan.invoke(params))["status"] == "error"

    rejected(request_id=ref, request=REQUEST)
    rejected(request_id=ref, contract_json=json.dumps(REQUEST))
    rejected(request_id="../a")
    rejected(request_id="")
    monkeypatch.setattr(tools, "_workspace", lambda _: b)
    rejected(request_id=ref)
    b.mkdir()
    (b / "scientific_data").symlink_to(a / "scientific_data", target_is_directory=True)
    rejected(request_id=ref)
    assert (
        json.loads(tools.sci_data_contract.invoke({"request": REQUEST}))["status"]
        == "error"
    )
    monkeypatch.setattr(tools, "_workspace", lambda _: a)
    path = tools._request_path(a, ref)
    path.write_text(
        json.dumps({**json.loads(path.read_text()), "research_goal": "changed"})
    )
    rejected(request_id=ref)
