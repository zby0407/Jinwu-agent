import io
import json
from unittest.mock import AsyncMock

import pytest
from langchain_core.messages import AIMessage
from PIL import Image
from starlette.applications import Starlette
from starlette.testclient import TestClient

from jw import solar_interpretation as si
from jw.http_api.solarmonitor_api import SOLARMONITOR_ROUTES

URL = "/api/solarmonitor/interpretation"
DAY = "20240510"
PREVIOUS = "20240509"
TARGET = {
    "date": DAY,
    "record_type": "full_disk",
    "instrument": "shmi_maglc",
    "filename": "shmi_maglc_fd_20240510_025830.png",
}


def _manifest(day, *, prewarm):
    assert not prewarm
    stamp = day + ("_025830" if day == DAY else "_185829")
    return {
        "date": day,
        "has_data": True,
        "source_url": f"https://solarmonitor.org/{day}/manifest.json",
        "fd": {"shmi_maglc": f"shmi_maglc_fd_{stamp}.png"},
        "ch": {"saia_chimr": f"saia_chimr_ch_{stamp}.png"},
        "regions": {
            "13664": {
                kind: {"shmi_maglc": f"shmi_maglc_{kind}_13664_{stamp}.png"}
                for kind in ("ap", "ar")
            }
        },
    }


def _asset(day, folder, sub, filename):
    out = io.BytesIO()
    Image.new("RGB", (90, 60), "red" if day == DAY else "blue").save(out, "PNG")
    return {
        "filename": filename,
        "source_url": f"https://solarmonitor.org/{day}/{folder}/{sub}/{filename}",
        "bytes": out.getvalue(),
    }


def _answer(images):
    return AIMessage(
        content=json.dumps(
            {
                "observation": "磁图中有成对的黑白斑块。",
                "change": "位置偏移。",
                "uncertainty": "不是标定 FITS。",
                "images_seen": images,
            }
        )
    )


@pytest.fixture
def model(monkeypatch):
    monkeypatch.setattr(si.sm, "fetch_manifest", _manifest)
    monkeypatch.setattr(si.sm, "fetch_asset", _asset)
    model = AsyncMock()
    model.ainvoke.return_value = _answer(2)
    monkeypatch.setattr(si, "_model", lambda: model)
    return model


@pytest.fixture
def client():
    with TestClient(Starlette(routes=SOLARMONITOR_ROUTES)) as client:
        yield client


def test_actual_images_timestamps_and_followup(client, model):
    context = {"question": "哪一块？", "notes": "个人笔记", "history": "先前解读"}
    response = client.post(URL, json={**TARGET, **context})
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    sources = response.json()["sources"]
    assert [s["time"] for s in sources] == [
        "2024-05-10 02:58:30 UTC",
        "2024-05-09 18:58:29 UTC",
    ]
    assert sources[0]["url"].endswith("/pngs/shmi/" + TARGET["filename"])
    assert all(s["image"] is True for s in sources)
    assert "base64" not in response.text and "个人笔记" not in response.text
    blocks = model.ainvoke.await_args.args[0][1].content
    assert all(value in blocks[0]["text"] for value in context.values())
    for index, source in enumerate(sources):
        assert source["time"] in blocks[1 + 2 * index]["text"]
        assert blocks[2 + 2 * index]["image_url"]["url"].startswith(
            "data:image/jpeg;base64,"
        )


@pytest.mark.parametrize("kind", ["ar", "ap", "ch"])
def test_comparison_uses_the_selected_product(client, model, kind):
    if kind == "ch":
        target = {
            **TARGET,
            "instrument": "saia_chimr",
            "filename": "saia_chimr_ch_20240510_025830.png",
        }
    else:
        target = {
            **TARGET,
            "record_type": "active_region",
            "region": "13664",
            "filename": f"shmi_maglc_{kind}_13664_20240510_025830.png",
        }
    sources = client.post(URL, json=target).json()["sources"]
    assert len(sources) == 2
    assert all(f"_{kind}_" in s["url"] for s in sources)
    assert all(("概率图" in s["label"]) == (kind == "ap") for s in sources)


@pytest.mark.parametrize("problem", ["duplicate", "missing", "wrong_date"])
def test_no_invented_change_without_independent_source(
    client, model, monkeypatch, problem
):
    def asset(day, folder, sub, filename):
        if day == PREVIOUS:
            if problem == "missing":
                raise OSError("offline")
            if problem == "wrong_date":
                filename = TARGET["filename"]
            if problem == "duplicate":
                day = DAY
        return _asset(day, folder, sub, filename)

    monkeypatch.setattr(si.sm, "fetch_asset", asset)
    model.ainvoke.return_value = _answer(1)
    result = client.post(URL, json=TARGET).json()
    assert len(result["sources"]) == 1
    assert "无法可靠判断" in result["change"] and "位置偏移" not in result["change"]


def test_missing_selected_frame_no_model_or_url_fallback(client, model):
    for filename in (
        "shmi_maglc_fd_20240510_000000.png",
        "https://example.org/other.png",
    ):
        response = client.post(URL, json={**TARGET, "filename": filename})
        assert response.status_code == 422
        assert "匹配的影像" in response.json()["error"]
    model.ainvoke.assert_not_awaited()


def test_empty_vision_or_malformed_model_output(client, model):
    model.ainvoke.return_value = _answer(0)
    response = client.post(URL, json=TARGET)
    assert response.status_code == 422
    assert "图片" in response.json()["error"]
    model.ainvoke.return_value = AIMessage(content="malformed internal response")
    response = client.post(URL, json=TARGET)
    assert response.status_code == 502
    assert "internal" not in response.text


def test_bad_request_rejected_before_lookup(client, monkeypatch):
    fetch = AsyncMock()
    monkeypatch.setattr(si, "interpret", fetch)
    for fields in (
        {"date": "20240231"},
        {"instrument": None},
        {"question": "问" * 2001},
        {"url": "other"},
    ):
        assert client.post(URL, json={**TARGET, **fields}).status_code == 400
    assert client.post(URL, content=b"x" * 65537).status_code == 413
    fetch.assert_not_called()


def test_region_summary_does_not_substitute_yesterday_for_missing_data(monkeypatch):
    manifest = _manifest(DAY, prewarm=False)
    manifest.update(
        ar_summary=[
            {
                "number": "13664",
                "pos": ["S18W34", ""],
                "area": ["", "1620"],
                "nspots": ["0", "48"],
            }
        ],
        issue_time=["issued", "valid"],
    )
    monkeypatch.setattr(si.sm, "fetch_manifest", lambda *a, **kw: manifest)
    q = si.InterpretationRequest(date=DAY, record_type="active_region", region="13664")
    report = si._source(q, DAY)
    assert report.time.endswith("valid")
    assert "黑子面积 缺测" in report.detail and "1620" not in report.detail
    assert "黑子数 0" in report.detail
    with pytest.raises(si.MissingEvidence):
        si._source(q, PREVIOUS)


def test_telemetry_keeps_only_selected_utc_day_and_valid_samples(monkeypatch):
    start = si._day_ms(DAY)
    points = [
        [start - 1, 99],
        [start + 60000, 8.2],
        [start, 1.5],
        [start + 90000, None],
        [start + 86400000, 98],
    ]
    live = {
        "source_url": "https://services.swpc.noaa.gov/",
        "unit": "nT",
        "series": [{"label": "Bt", "points": points}],
    }
    monkeypatch.setattr(
        si.sm, "fetch_telemetry", lambda *a: {"live": live, "label": "ACE"}
    )
    source = si._telemetry_source("ace-mag", DAY)
    assert source.url == live["source_url"]
    assert "2 个有效样本" in source.detail
    assert "最低 1.5，最高 8.2 nT（00:01:00 UTC）" in source.detail
    monkeypatch.setattr(
        si.sm,
        "fetch_plot",
        lambda inst, day: _asset(day, "pngs", "ace", f"plot_{day}.png"),
    )
    fallback = si._telemetry_source("ace-mag", "20240508")
    assert fallback.image and "仅定性" in fallback.label


def test_event_source_matches_id_and_type_but_compares_daily_counts(monkeypatch):
    row = {
        "event_id": "50",
        "type": "XRA",
        "begin": "0620",
        "max": "0625",
        "end": "0630",
        "particulars": "X4.0",
    }
    data = {
        "available": True,
        "source_url": "https://solarmonitor.org/",
        "events": [row, {**row, "type": "RBR"}],
    }
    monkeypatch.setattr(si.sm, "fetch_events", lambda day: data)
    q = si.InterpretationRequest(
        date=DAY, record_type="swpc_event", event_id="50", event_type="XRA"
    )
    assert (
        "X4.0" in si._source(q, DAY).detail and "RBR" not in si._source(q, DAY).detail
    )
    assert si._source(q, PREVIOUS).detail == "公报中 XRA 事件 1 个"
    with pytest.raises(si.MissingEvidence):
        si._source(q.model_copy(update={"event_id": "51"}), DAY)
