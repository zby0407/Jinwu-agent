import json
import time
from types import SimpleNamespace

import httpx
import pytest

from jw.coding_plan_usage import (
    _fetch_zhipu,
    active_coding_plan,
    classify_coding_endpoint,
    normalize_alibaba_usage,
    normalize_codex_usage,
    normalize_kimi_usage,
    normalize_magpie_quota,
    normalize_zhipu_usage,
)


def test_kimi_old_shape_uses_remaining_as_remaining_not_used():
    plan = normalize_kimi_usage(
        {
            "usage": {
                "limit": 100,
                "remaining": 25,
                "resetTime": "2026-03-01T00:00:00Z",
            },
            "limits": [
                {
                    "detail": {
                        "limit": 50,
                        "remaining": 40,
                        "resetTime": "2026-02-24T05:00:00Z",
                    },
                    "window": {"duration": 300, "timeUnit": "MINUTE"},
                }
            ],
            "parallel": {"limit": 3},
            "user": {"membership": {"level": "LEVEL_PLUS"}},
        },
        active=True,
    )

    assert plan["status"] == "ok"
    assert plan["planType"] == "plus"
    assert plan["metadata"]["parallelLimit"] == 3
    windows = {window["id"]: window for window in plan["windows"]}
    assert windows["fiveHour"]["used"] == 10
    assert windows["fiveHour"]["percent"] == 20
    assert windows["weekly"]["used"] == 75
    assert windows["weekly"]["percent"] == 75


def test_kimi_ratio_shape_scales_fractional_used_ratio():
    plan = normalize_kimi_usage(
        {
            "usages": {
                "limit_5h": {"used_ratio": 0.125, "reset_time": "2026-02-24T05:00:00Z"},
                "limit_7d": {"used_ratio": 0.5, "reset_time": "2026-03-01T00:00:00Z"},
                "limit_month_code": {
                    "used_ratio": 12.5,
                    "reset_time": "2026-03-01T00:00:00Z",
                },
            }
        },
        active=True,
    )
    windows = {window["id"]: window for window in plan["windows"]}
    assert windows["fiveHour"]["percent"] == 12.5
    assert windows["weekly"]["percent"] == 50
    assert windows["monthlyCode"]["percent"] == 12.5


def test_zhipu_windows_are_classified_by_unit_not_array_position():
    reset_ms = 1_772_000_000_000
    plan = normalize_zhipu_usage(
        {
            "success": True,
            "code": 200,
            "data": {
                "level": "pro",
                "limits": [
                    {
                        "type": "TOKENS_LIMIT",
                        "unit": 6,
                        "usage": 10000,
                        "currentValue": 7100,
                        "percentage": 3,
                        "nextResetTime": reset_ms,
                    },
                    {
                        "type": "CREDIT_LIMIT",
                        "unit": 3,
                        "usage": 2000,
                        "currentValue": 120,
                        "percentage": 1,
                        "nextResetTime": reset_ms,
                    },
                    {
                        "type": "TIME_LIMIT",
                        "unit": 5,
                        "usage": 100,
                        "currentValue": 8,
                        "percentage": 8,
                        "usageDetails": [{"modelCode": "web-search", "usage": 5}],
                    },
                ],
            },
        },
        active=True,
    )

    assert plan["status"] == "ok"
    windows = {window["id"]: window for window in plan["windows"]}
    assert windows["weekly"]["percent"] == 71
    assert windows["weekly"]["unit"] == "tokens"
    assert windows["fiveHour"]["percent"] == 6
    assert windows["fiveHour"]["unit"] == "credits"
    assert windows["monthlyTools"]["percent"] == 8
    assert plan["metadata"]["toolUsage"] == [{"id": "web-search", "used": 5}]


def test_zhipu_business_failure_is_no_plan_despite_http_success_shape():
    plan = normalize_zhipu_usage(
        {"success": False, "code": 500, "msg": "用户不存在 Coding Plan"},
        active=True,
    )
    assert plan["status"] == "no-plan"
    assert plan["errorKind"] == "no-plan"


def test_alibaba_nested_shape_reads_used_total_and_reset():
    plan = normalize_alibaba_usage(
        {
            "code": "200",
            "data": {
                "DataV2": {
                    "data": {
                        "data": {
                            "codingPlanInstanceInfos": [
                                {
                                    "status": "VALID",
                                    "planName": "Pro",
                                    "codingPlanQuotaInfo": {
                                        "per5HourUsedQuota": 12,
                                        "per5HourTotalQuota": 100,
                                        "per5HourQuotaNextRefreshTime": int(
                                            (time.time() + 3600) * 1000
                                        ),
                                        "perWeekUsedQuota": 300,
                                        "perWeekTotalQuota": 1000,
                                        "perWeekQuotaNextRefreshTime": int(
                                            (time.time() + 3600) * 1000
                                        ),
                                    },
                                }
                            ]
                        }
                    }
                }
            },
        },
        active=True,
    )

    assert plan["status"] == "ok"
    assert plan["planType"] == "Pro"
    windows = {window["id"]: window for window in plan["windows"]}
    assert windows["fiveHour"]["percent"] == 12
    assert windows["weekly"]["percent"] == 30
    assert windows["fiveHour"]["resetAt"].endswith("Z")


def test_alibaba_does_not_fabricate_zero_usage_when_quota_fields_missing():
    plan = normalize_alibaba_usage(
        {
            "code": "200",
            "data": {
                "codingPlanInstanceInfos": [
                    {"status": "VALID", "codingPlanQuotaInfo": {}}
                ]
            },
        },
        active=True,
    )
    assert plan["status"] == "no-plan"
    assert plan["windows"] == []


def test_codex_windows_are_classified_by_duration_not_primary_secondary_position():
    plan = normalize_codex_usage(
        {
            "rateLimits": {
                "planType": "pro",
                "primary": {
                    "usedPercent": 40,
                    "windowDurationMins": 10080,
                    "resetsAt": 1_772_000_000,
                },
                "secondary": {
                    "usedPercent": 12,
                    "windowDurationMins": 300,
                    "resetsAt": 1_772_000_000,
                },
                "credits": {"hasCredits": True, "unlimited": False, "balance": "8.50"},
            }
        },
        {"summary": {"lifetimeTokens": 1234}},
        active=True,
    )
    windows = {window["id"]: window for window in plan["windows"]}
    assert windows["fiveHour"]["percent"] == 12
    assert windows["weekly"]["percent"] == 40
    assert plan["metadata"]["creditsBalance"] == "8.50"
    assert plan["metadata"]["lifetimeTokens"] == 1234


def test_custom_endpoint_classification_covers_supported_coding_plans():
    assert classify_coding_endpoint("https://api.kimi.com/coding/") == "kimi-coding"
    assert classify_coding_endpoint("https://api.kimi.ai/coding/v1") == "kimi-coding"
    assert (
        classify_coding_endpoint("https://open.bigmodel.cn/api/coding/paas/v4")
        == "zhipu-code"
    )
    assert (
        classify_coding_endpoint("https://api.z.ai/api/coding/paas/v4") == "zhipu-code"
    )
    assert (
        classify_coding_endpoint("https://coding-intl.dashscope.aliyuncs.com/v1")
        == "dashscope-code"
    )
    assert classify_coding_endpoint("https://api.moonshot.cn/v1") is None


def test_active_plan_detection_only_uses_explicit_coding_plan_configuration():
    config = SimpleNamespace(provider="zhipu", zhipu_api_key="ordinary-key")
    assert active_coding_plan(config) is None

    config = SimpleNamespace(provider="zhipu-code", zhipu_api_key="coding-key")
    assert active_coding_plan(config)["id"] == "zhipu-code"

    config = SimpleNamespace(
        provider="custom-anthropic",
        custom_anthropic_base_url="https://api.kimi.com/coding/",
        custom_anthropic_api_key="kimi-key",
    )
    assert active_coding_plan(config) == {
        "id": "kimi-coding",
        "key": "kimi-key",
        "baseUrl": "https://api.kimi.com/coding/",
        "source": "custom-anthropic",
    }


@pytest.mark.asyncio
async def test_zhipu_retries_bearer_after_raw_key_auth_denial_without_leaking_key():
    key = "secret-zhipu-key"
    seen = []

    def respond(request: httpx.Request) -> httpx.Response:
        seen.append(request.headers.get("authorization"))
        if len(seen) == 1:
            return httpx.Response(401, json={"error": "bad key"})
        return httpx.Response(
            200,
            json={
                "success": True,
                "data": {
                    "limits": [
                        {
                            "type": "CREDIT_LIMIT",
                            "unit": 3,
                            "usage": 100,
                            "currentValue": 20,
                            "nextResetTime": 1_772_000_000_000,
                        }
                    ]
                },
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        plan = await _fetch_zhipu(
            client, key, "https://open.bigmodel.cn/api/coding/paas/v4", True
        )

    assert seen == [key, f"Bearer {key}"]
    assert plan["status"] == "ok"
    assert key not in json.dumps(plan, ensure_ascii=False)


@pytest.mark.asyncio
async def test_http_route_returns_credential_free_payload_and_query_controls(
    monkeypatch,
):
    import jw.langgraph_dev.http as http_module

    calls = []

    async def fake_collect(**kwargs):
        calls.append(kwargs)
        return {
            "ok": True,
            "generatedAt": "2026-02-24T00:00:00Z",
            "activeProvider": kwargs.get("active_provider"),
            "plans": [
                {
                    "id": "zhipu-code",
                    "label": "智谱 CodePlan",
                    "connected": True,
                    "active": True,
                    "status": "ok",
                    "windows": [
                        {"id": "fiveHour", "label": "5 小时滚动窗口", "percent": 12}
                    ],
                }
            ],
        }

    monkeypatch.setattr(http_module, "collect_coding_plan_usage", fake_collect)
    transport = httpx.ASGITransport(app=http_module.app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        response = await client.get(
            "/api/coding-plan-usage?refresh=1&provider=zhipu-code&model=autoclaw-cn/zaicoding_glm-5.3"
        )

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert calls == [
        {
            "include_codex": True,
            "active_provider": "zhipu-code",
            "active_model": "autoclaw-cn/zaicoding_glm-5.3",
            "refresh": True,
        }
    ]
    body = response.text
    assert "secret" not in body.lower()
    assert "api_key" not in body
    assert response.json()["plans"][0]["windows"][0]["percent"] == 12


@pytest.mark.asyncio
async def test_collect_uses_custom_coding_endpoint_and_cache_key_never_contains_secret(
    monkeypatch,
):
    import jw.coding_plan_usage as module

    module._cache.clear()
    key = "secret-custom-coding-key"
    config = SimpleNamespace(
        provider="custom-openai",
        custom_openai_base_url="https://open.bigmodel.cn/api/coding/paas/v4",
        custom_openai_api_key=key,
        custom_anthropic_base_url="",
        custom_anthropic_api_key="",
        zhipu_api_key="",
        dashscope_api_key="",
        kimi_api_key="",
    )
    monkeypatch.setattr("jw.config.get_effective_config", lambda: config)
    calls = []

    async def fake_fetch(_client, candidate, active):
        calls.append((candidate["id"], active))
        return {
            "id": candidate["id"],
            "label": "智谱 CodePlan",
            "connected": True,
            "active": active,
            "status": "ok",
            "planType": "pro",
            "windows": [{"id": "fiveHour", "label": "5 小时滚动窗口", "percent": 6}],
            "metadata": {},
            "error": None,
            "errorKind": None,
        }

    monkeypatch.setattr(module, "_fetch_active_plan", fake_fetch)
    payload = await module.collect_coding_plan_usage(include_codex=False)
    assert calls == [("zhipu-code", True)]
    assert payload["plans"][0]["active"] is True
    assert key not in json.dumps(payload, ensure_ascii=False)
    assert key not in next(iter(module._cache.keys()))

    await module.collect_coding_plan_usage(include_codex=False)
    assert len(calls) == 1
    await module.collect_coding_plan_usage(include_codex=False, refresh=True)
    assert len(calls) == 2


@pytest.mark.asyncio
async def test_collect_does_not_probe_ordinary_payg_keys_as_coding_plans(monkeypatch):
    import jw.coding_plan_usage as module

    module._cache.clear()
    config = SimpleNamespace(
        provider="zhipu",
        custom_openai_base_url="",
        custom_openai_api_key="",
        custom_anthropic_base_url="",
        custom_anthropic_api_key="",
        zhipu_api_key="ordinary-zhipu-key",
        dashscope_api_key="ordinary-dashscope-key",
        kimi_api_key="ordinary-kimi-key",
    )
    monkeypatch.setattr("jw.config.get_effective_config", lambda: config)

    async def fail_fetch(*_args, **_kwargs):
        raise AssertionError("ordinary provider keys must not be probed")

    monkeypatch.setattr(module, "_fetch_active_plan", fail_fetch)
    payload = await module.collect_coding_plan_usage(include_codex=False)
    assert payload["plans"] == []


def test_kimi_unknown_timed_window_is_not_misclassified_as_five_hour():
    plan = normalize_kimi_usage(
        {
            "limits": [
                {
                    "window": {"duration": 60, "timeUnit": "TIME_UNIT_MINUTE"},
                    "detail": {
                        "limit": "10",
                        "remaining": "5",
                        "resetTime": "2026-02-24T01:00:00Z",
                    },
                }
            ]
        },
        active=True,
    )
    assert plan["windows"][0]["id"] == "rolling60m"
    assert plan["windows"][0]["label"] == "60 分钟窗口"
    assert all(window["id"] != "fiveHour" for window in plan["windows"])


def test_alibaba_false_success_and_login_are_business_failures_not_empty_plans():
    login = normalize_alibaba_usage(
        {"success": False, "code": "ConsoleNeedLogin", "message": "please login"},
        active=True,
    )
    assert login["status"] == "error"
    assert login["errorKind"] == "unsupported"

    refused = normalize_alibaba_usage(
        {"success": False, "statusCode": 403, "message": "unauthorized"},
        active=True,
    )
    # Numeric non-200 statuses are classified before the generic success frame.
    assert refused["errorKind"] == "auth"


def test_alibaba_expired_instance_does_not_supply_stale_quota():
    plan = normalize_alibaba_usage(
        {
            "code": "200",
            "data": {
                "codingPlanInstanceInfos": [
                    {
                        "status": "EXPIRED",
                        "codingPlanQuotaInfo": {
                            "per5HourUsedQuota": 1,
                            "per5HourTotalQuota": 100,
                        },
                    }
                ]
            },
        },
        active=True,
    )
    assert plan["status"] == "no-plan"
    assert plan["windows"] == []


def test_alibaba_window_requires_both_used_and_positive_total():
    plan = normalize_alibaba_usage(
        {
            "code": "200",
            "data": {
                "codingPlanInstanceInfos": [
                    {
                        "status": "VALID",
                        "codingPlanQuotaInfo": {
                            "per5HourTotalQuota": 100,
                            "perWeekUsedQuota": 10,
                            "perWeekTotalQuota": 0,
                        },
                    }
                ]
            },
        },
        active=True,
    )
    assert plan["status"] == "no-plan"
    assert plan["windows"] == []


@pytest.mark.asyncio
@pytest.mark.parametrize("rejection_status", [401, 404])
async def test_alibaba_region_bound_key_falls_back_to_other_console(rejection_status):
    from jw.coding_plan_usage import _fetch_alibaba

    key = "secret-alibaba-key"
    hosts = []

    def respond(request: httpx.Request) -> httpx.Response:
        hosts.append(request.url.host)
        if request.url.host == "bailian.console.aliyun.com":
            return httpx.Response(rejection_status, json={"message": "unknown key"})
        return httpx.Response(
            200,
            json={
                "code": "200",
                "data": {
                    "codingPlanInstanceInfos": [
                        {
                            "status": "VALID",
                            "codingPlanQuotaInfo": {
                                "per5HourUsedQuota": 5,
                                "per5HourTotalQuota": 100,
                            },
                        }
                    ]
                },
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        plan = await _fetch_alibaba(
            client, key, "https://coding.dashscope.aliyuncs.com/v1", True
        )

    assert hosts == [
        "bailian.console.aliyun.com",
        "modelstudio.console.alibabacloud.com",
    ]
    assert plan["status"] == "ok"
    assert plan["windows"][0]["percent"] == 5
    assert key not in json.dumps(plan, ensure_ascii=False)


@pytest.mark.asyncio
async def test_alibaba_console_need_login_does_not_retry_other_region():
    from jw.coding_plan_usage import _fetch_alibaba

    calls = 0

    def respond(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(
            200,
            json={
                "success": False,
                "code": "ConsoleNeedLogin",
                "message": "please login",
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        plan = await _fetch_alibaba(
            client, "secret", "https://coding.dashscope.aliyuncs.com/v1", True
        )

    assert calls == 1
    assert plan["errorKind"] == "unsupported"


@pytest.mark.asyncio
async def test_zhipu_retries_bearer_when_business_envelope_rejects_raw_key():
    key = "secret-zhipu-key"
    seen = []

    def respond(request: httpx.Request) -> httpx.Response:
        seen.append(request.headers.get("authorization"))
        if len(seen) == 1:
            return httpx.Response(
                200, json={"success": False, "code": 401, "msg": "token invalid"}
            )
        return httpx.Response(
            200,
            json={
                "success": True,
                "data": {
                    "limits": [
                        {
                            "type": "CREDIT_LIMIT",
                            "unit": 3,
                            "usage": 100,
                            "currentValue": 20,
                        }
                    ]
                },
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        plan = await _fetch_zhipu(client, key, "", True)

    assert seen == [key, f"Bearer {key}"]
    assert plan["status"] == "ok"


def test_zhipu_duplicate_window_rows_are_ambiguous_and_not_guessed():
    plan = normalize_zhipu_usage(
        {
            "success": True,
            "data": {
                "limits": [
                    {
                        "type": "CREDIT_LIMIT",
                        "unit": 3,
                        "usage": 100,
                        "currentValue": 10,
                    },
                    {
                        "type": "CREDIT_LIMIT",
                        "unit": 3,
                        "usage": 200,
                        "currentValue": 20,
                    },
                    {
                        "type": "TOKENS_LIMIT",
                        "unit": 6,
                        "usage": 1000,
                        "currentValue": 100,
                    },
                ]
            },
        },
        active=True,
    )
    ids = {window["id"] for window in plan["windows"]}
    assert "fiveHour" not in ids
    assert "weekly" in ids


@pytest.mark.asyncio
async def test_upstream_error_text_cannot_echo_api_key_into_browser_payload():
    import jw.coding_plan_usage as module

    key = "secret-echoed-key"

    def respond(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, json={"success": False, "code": 500, "msg": f"token {key} failed"}
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        plan = await module._fetch_active_plan(
            client,
            {"id": "zhipu-code", "key": key, "baseUrl": "", "source": "provider"},
            True,
        )

    assert plan["status"] == "error"
    assert key not in json.dumps(plan, ensure_ascii=False)
    assert "[redacted]" in plan["error"]


@pytest.mark.asyncio
async def test_model_override_controls_which_plan_is_marked_active(monkeypatch):
    import jw.coding_plan_usage as module

    module._cache.clear()
    config = SimpleNamespace(
        provider="zhipu-code",
        custom_openai_base_url="",
        custom_openai_api_key="",
        custom_anthropic_base_url="",
        custom_anthropic_api_key="",
        zhipu_api_key="key",
        dashscope_api_key="",
        kimi_api_key="",
    )
    monkeypatch.setattr("jw.config.get_effective_config", lambda: config)

    async def fake_plan(_client, _candidate, active):
        return {
            "id": "zhipu-code",
            "label": "智谱 CodePlan",
            "active": active,
            "status": "ok",
            "windows": [],
        }

    async def fake_codex(active):
        return {
            "id": "codex",
            "label": "Codex",
            "active": active,
            "status": "ok",
            "windows": [],
        }

    monkeypatch.setattr(module, "_fetch_active_plan", fake_plan)
    monkeypatch.setattr(module, "_fetch_codex", fake_codex)
    payload = await module.collect_coding_plan_usage(
        include_codex=True, active_provider="openai", refresh=True
    )

    plans = {plan["id"]: plan for plan in payload["plans"]}
    assert plans["zhipu-code"]["active"] is False
    assert plans["codex"]["active"] is True


def test_codex_prefers_explicit_codex_limit_bucket_over_legacy_projection():
    plan = normalize_codex_usage(
        {
            "rateLimits": {
                "planType": "pro",
                "primary": {
                    "usedPercent": 90,
                    "windowDurationMins": 300,
                    "resetsAt": 1_772_000_000,
                },
            },
            "rateLimitsByLimitId": {
                "codex": {
                    "planType": "pro",
                    "primary": {
                        "usedPercent": 12,
                        "windowDurationMins": 300,
                        "resetsAt": 1_772_000_000,
                    },
                    "secondary": {
                        "usedPercent": 34,
                        "windowDurationMins": 10080,
                        "resetsAt": 1_772_000_000,
                    },
                }
            },
        },
        {},
        active=True,
    )
    windows = {window["id"]: window for window in plan["windows"]}
    assert windows["fiveHour"]["percent"] == 12
    assert windows["weekly"]["percent"] == 34


def test_magpie_quota_snapshot_is_normalized_without_account_identifiers():
    plan = normalize_magpie_quota(
        {
            "data": [
                {
                    "provider": "autoclaw-cn",
                    "name": "AutoClaw 国内 (Zhipu)",
                    "kind": "subscription",
                    "plan": "subscription",
                    "user": "182****3102",
                    "balance": "4,059 积分",
                    "windows": [
                        {
                            "name": "本轮消耗",
                            "used": 61.3,
                            "remaining": 38.7,
                            "amount": 6441,
                            "limit": 10500,
                            "display": "6,441 / 10,500 积分",
                            "unit": "积分",
                        },
                        {"name": "积分余额", "balance": 4059, "unit": "积分"},
                    ],
                }
            ]
        },
        "autoclaw-cn",
        active=True,
    )

    assert plan is not None
    assert plan["id"] == "magpie-autoclaw-cn"
    assert plan["label"] == "AutoClaw 国内 (Zhipu)"
    assert plan["active"] is True
    assert plan["windows"][0]["used"] == 6441
    assert plan["windows"][0]["limit"] == 10500
    assert plan["windows"][0]["percent"] == 61.3
    assert plan["windows"][0]["display"] == "6,441 / 10,500 积分"
    assert len(plan["windows"]) == 1
    assert plan["metadata"]["creditsBalance"] == "4,059 积分"
    assert "182" not in json.dumps(plan, ensure_ascii=False)


def test_magpie_balance_only_provider_is_not_treated_as_coding_plan():
    assert (
        normalize_magpie_quota(
            {"data": [{"provider": "siliconflow", "kind": "balance", "windows": []}]},
            "siliconflow",
        )
        is None
    )


@pytest.mark.asyncio
async def test_magpie_proxy_uses_selected_provider_scoped_model_owner(monkeypatch):
    import jw.coding_plan_usage as module

    module._cache.clear()
    config = SimpleNamespace(
        provider="custom-openai",
        model="autoclaw-cn/zai_auto",
        custom_openai_base_url="http://127.0.0.1:3425/v1",
        custom_openai_api_key="secret-magpie-key",
        custom_anthropic_base_url="",
        custom_anthropic_api_key="",
        zhipu_api_key="",
        dashscope_api_key="",
        kimi_api_key="",
    )
    monkeypatch.setattr("jw.config.get_effective_config", lambda: config)
    seen = []

    async def fake_magpie(_client, context, active):
        seen.append((context, active))
        return {
            "id": "magpie-autoclaw-cn",
            "label": "AutoClaw 国内 (Zhipu)",
            "connected": True,
            "active": active,
            "status": "ok",
            "windows": [{"id": "magpieWindow1", "label": "本轮消耗", "percent": 61.3}],
            "metadata": {"source": "magpie"},
            "error": None,
            "errorKind": None,
        }

    monkeypatch.setattr(module, "_fetch_magpie_plan", fake_magpie)
    payload = await module.collect_coding_plan_usage(
        include_codex=False,
        active_provider="custom-openai",
        active_model="autoclaw-cn/zaicoding_glm-5.3",
        refresh=True,
    )

    assert len(seen) == 1
    assert seen[0][0]["owner"] == "autoclaw-cn"
    assert seen[0][0]["model"] == "autoclaw-cn/zaicoding_glm-5.3"
    assert seen[0][0]["quotaUrl"] == "http://127.0.0.1:3425/v1/magpie/quotas"
    assert seen[0][1] is True
    assert payload["plans"][0]["id"] == "magpie-autoclaw-cn"
    assert "secret-magpie-key" not in json.dumps(payload, ensure_ascii=False)


@pytest.mark.asyncio
async def test_named_custom_openai_coding_plan_account_is_detected_and_active(
    monkeypatch,
):
    import jw.coding_plan_usage as module

    module._cache.clear()
    named_id = "custom-openai-" + "a" * 32
    config = SimpleNamespace(
        provider="custom-openai",
        model="auto/claude-opus-5-5",
        custom_openai_base_url="http://127.0.0.1:3425/v1",
        custom_openai_api_key="magpie-key",
        custom_openai_accounts={
            named_id: {
                "name": "Zhipu Coding",
                "model": "glm-5",
                "base_url": "https://open.bigmodel.cn/api/coding/paas/v4",
                "api_key": "secret-zhipu-key",
            }
        },
        custom_anthropic_base_url="",
        custom_anthropic_api_key="",
        zhipu_api_key="",
        dashscope_api_key="",
        kimi_api_key="",
    )
    monkeypatch.setattr("jw.config.get_effective_config", lambda: config)

    async def fake_active(_client, candidate, active):
        return {
            "id": candidate["id"],
            "label": "智谱 CodePlan",
            "connected": True,
            "active": active,
            "status": "ok",
            "windows": [{"id": "fiveHour", "label": "5 小时滚动窗口", "percent": 20}],
            "metadata": {},
            "error": None,
            "errorKind": None,
        }

    async def fake_magpie(_client, context, active):
        return [
            {
                "id": "magpie-autoclaw-cn",
                "label": "AutoClaw 国内 (Zhipu)",
                "connected": True,
                "active": active,
                "status": "ok",
                "windows": [
                    {"id": "magpieWindow1", "label": "本轮消耗", "percent": 40}
                ],
                "metadata": {"source": "magpie"},
                "error": None,
                "errorKind": None,
            }
        ]

    monkeypatch.setattr(module, "_fetch_active_plan", fake_active)
    monkeypatch.setattr(module, "_fetch_magpie_plan", fake_magpie)

    payload = await module.collect_coding_plan_usage(
        include_codex=False,
        active_provider=named_id,
        active_model="glm-5",
        refresh=True,
    )
    plans = {plan["id"]: plan for plan in payload["plans"]}
    assert plans["zhipu-code"]["active"] is True
    assert plans["magpie-autoclaw-cn"]["active"] is False
    assert "secret-zhipu-key" not in json.dumps(payload, ensure_ascii=False)


def test_magpie_auto_or_unscoped_model_returns_all_subscription_rows():
    import jw.coding_plan_usage as module

    payload = {
        "data": [
            {
                "provider": "autoclaw-cn",
                "name": "AutoClaw 国内",
                "kind": "subscription",
                "windows": [
                    {
                        "name": "本轮消耗",
                        "used": 35.0,
                        "amount": 350,
                        "limit": 1000,
                        "unit": "积分",
                    }
                ],
            },
            {
                "provider": "kimi-coding",
                "name": "Kimi Coding",
                "kind": "subscription",
                "windows": [
                    {
                        "name": "5小时",
                        "used": 10.0,
                        "amount": 10,
                        "limit": 100,
                        "unit": "次",
                    }
                ],
            },
            {"provider": "siliconflow", "kind": "balance", "windows": []},
        ]
    }
    plans = module.normalize_magpie_quotas(payload, "auto", active=True)
    assert [p["id"] for p in plans] == ["magpie-autoclaw-cn", "magpie-kimi-coding"]
    assert all(p["active"] is False for p in plans)

    preferred = module.normalize_magpie_quotas(payload, "kimi-coding", active=True)
    by_id = {p["id"]: p for p in preferred}
    assert by_id["magpie-kimi-coding"]["active"] is True
    assert by_id["magpie-autoclaw-cn"]["active"] is False


@pytest.mark.asyncio
async def test_switching_to_opencode_go_falls_back_to_local_magpie_quotas(monkeypatch):
    import jw.coding_plan_usage as module

    module._cache.clear()
    opencode_id = "custom-openai-" + "b" * 32
    config = SimpleNamespace(
        provider="custom-openai",
        model="auto/claude-opus-5-5",
        custom_openai_base_url="http://127.0.0.1:3425/v1",
        custom_openai_api_key="local-key",
        custom_openai_accounts={
            opencode_id: {
                "name": "OpenCode Go",
                "model": "subq-model",
                "base_url": "https://opencode.ai/inference/go/openai/v1",
                "api_key": "oc-key",
            }
        },
        custom_anthropic_base_url="",
        custom_anthropic_api_key="",
        zhipu_api_key="",
        dashscope_api_key="",
        kimi_api_key="",
    )
    monkeypatch.setattr("jw.config.get_effective_config", lambda: config)
    seen = []

    async def fake_magpie(_client, context, active):
        seen.append((context, active))
        return [
            {
                "id": "magpie-autoclaw-cn",
                "label": "AutoClaw 国内",
                "connected": True,
                "active": active,
                "status": "ok",
                "windows": [
                    {"id": "magpieWindow1", "label": "本轮消耗", "percent": 50}
                ],
                "metadata": {"source": "magpie"},
                "error": None,
                "errorKind": None,
            }
        ]

    monkeypatch.setattr(module, "_fetch_magpie_plan", fake_magpie)
    payload = await module.collect_coding_plan_usage(
        include_codex=False,
        active_provider=opencode_id,
        active_model="subq-model",
        refresh=True,
    )
    assert len(seen) == 1
    assert seen[0][0]["quotaUrl"] == "http://127.0.0.1:3425/v1/magpie/quotas"
    assert seen[0][1] is False
    assert payload["plans"][0]["id"] == "magpie-autoclaw-cn"
    assert payload["plans"][0]["active"] is False
