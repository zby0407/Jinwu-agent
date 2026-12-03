import asyncio
from subprocess import TimeoutExpired

import httpx
from starlette.applications import Starlette
from starlette.routing import Route

from jw.langgraph_dev import resource_monitor as monitor


def test_windows_gpu_aggregates_processes_by_engine_without_identifiers():
    adapter = "luid_0x00000000_0x000000ab_phys_0"
    devices = monitor._windows_devices(
        {
            "engines": [
                {
                    "Name": f"pid_10_{adapter}_eng_0_engtype_3D",
                    "UtilizationPercentage": 20,
                },
                {
                    "Name": f"pid_22_{adapter}_eng_0_engtype_3D",
                    "UtilizationPercentage": 35,
                },
                {
                    "Name": f"pid_22_{adapter}_eng_1_engtype_Compute",
                    "UtilizationPercentage": 40,
                },
            ],
            "memory": [
                {"Name": adapter, "DedicatedUsage": 0, "SharedUsage": 2 * 1024**3}
            ],
        }
    )
    assert len(devices) == 1
    assert devices[0]["utilizationPercent"] == 55
    assert devices[0]["dedicatedUsedBytes"] == 0
    assert devices[0]["dedicatedTotalBytes"] is None
    assert devices[0]["sharedUsedBytes"] == 2 * 1024**3
    assert "luid" not in str(devices)


def test_nvidia_missing_metrics_are_nullable(monkeypatch):
    monkeypatch.setattr(
        monitor, "_run_query", lambda _: "0, NVIDIA GPU, 0, 512, 8192, N/A, 15.5\n"
    )
    [device] = monitor._nvidia_devices("nvidia-smi")
    assert device["utilizationPercent"] == 0
    assert device["dedicatedUsedBytes"] == 512 * 1024**2
    assert device["dedicatedTotalBytes"] == 8192 * 1024**2
    assert device["temperatureC"] is None
    assert device["powerW"] == 15.5


def test_unreadable_gpu_preserves_host_metrics(monkeypatch):
    def timeout(argv):
        raise TimeoutExpired(argv[0], 4)

    monkeypatch.setattr(monitor.shutil, "which", lambda _: "nvidia-smi")
    monkeypatch.setattr(monitor, "_run_query", timeout)
    result = monitor._collect()
    assert result["gpu"] == {"status": "unavailable", "source": None, "devices": []}
    assert result["memory"]["totalBytes"] > 0
    assert 0 <= result["cpuPercent"] <= 100


def test_endpoint_is_loopback_only_and_reuses_a_fresh_sample(monkeypatch):
    calls = []
    sample = {"sampledAt": "2026-12-03T08:00:00+00:00"}

    def collect():
        calls.append(True)
        return sample

    monkeypatch.setattr(monitor, "_collect", collect)
    monkeypatch.setattr(monitor, "_last_sample", None)
    monkeypatch.setattr(monitor, "_sample_at", float("-inf"))
    app = Starlette(
        routes=[Route(monitor.RESOURCE_MONITOR_PATH, monitor.get_resource_monitor)]
    )

    async def get(host):
        transport = httpx.ASGITransport(app=app, client=(host, 50000))
        async with httpx.AsyncClient(
            transport=transport, base_url="http://test"
        ) as client:
            return await client.get(monitor.RESOURCE_MONITOR_PATH)

    denied = asyncio.run(get("192.0.2.10"))
    assert denied.status_code == 403
    assert calls == []

    for host in ("127.0.0.1", "::1"):
        response = asyncio.run(get(host))
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert response.json() == sample
    assert len(calls) == 1
