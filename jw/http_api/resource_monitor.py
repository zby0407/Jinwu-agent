"""Read-only resource samples for the local JW backend host."""

from __future__ import annotations

import asyncio
import csv
import ipaddress
import json
import re
import shutil
import subprocess
import sys
import threading
import time
from datetime import UTC, datetime
from math import isfinite

import psutil
from starlette.requests import Request
from starlette.responses import JSONResponse

from jw import paths

RESOURCE_MONITOR_PATH = "/api/resource-monitor"
_SAMPLE_INTERVAL = 5
_GPU_TIMEOUT = 4
_MIB = 1024**2
_SNAPSHOT_LOCK = threading.Lock()
_last_sample: dict | None = None
_sample_at = float("-inf")

_WINDOWS_GPU_QUERY = r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$engines = @(Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine |
    Select-Object Name, UtilizationPercentage)
$memory = @(Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory |
    Select-Object Name, DedicatedUsage, SharedUsage)
@{ engines = $engines; memory = $memory } | ConvertTo-Json -Depth 3 -Compress
"""
_WINDOWS_GPU_ID = re.compile(r"luid_0x[0-9a-f]+_0x[0-9a-f]+_phys_\d+", re.IGNORECASE)
_WINDOWS_ENGINE_ID = re.compile(r"_eng_(\d+)_", re.IGNORECASE)
_NO_STORE = {"Cache-Control": "no-store"}


def _number(value: object) -> float | None:
    try:
        result = float(str(value))
    except ValueError:
        return None
    return result if isfinite(result) and result >= 0 else None


def _bytes(value: object, unit: int = 1) -> int | None:
    amount = _number(value)
    return int(amount * unit) if amount is not None else None


def _run_query(argv: list[str]) -> str:
    return subprocess.run(
        argv,
        check=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        timeout=_GPU_TIMEOUT,
        encoding="utf-8",
        errors="replace",
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    ).stdout


def _nvidia_devices(executable: str) -> list[dict]:
    output = _run_query(
        [
            executable,
            "--query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw",
            "--format=csv,noheader,nounits",
        ]
    )
    devices = []
    for row in csv.reader(output.splitlines(), skipinitialspace=True):
        if len(row) != 7 or not row[0].isdigit():
            continue
        index, name, utilization, used, total, temperature, power = row
        devices.append(
            {
                "id": f"nvidia-{index}",
                "name": name.strip() or f"GPU {index}",
                "utilizationPercent": _number(utilization),
                "dedicatedUsedBytes": _bytes(used, _MIB),
                "dedicatedTotalBytes": _bytes(total, _MIB),
                "sharedUsedBytes": None,
                "temperatureC": _number(temperature),
                "powerW": _number(power),
            }
        )
    return devices


def _windows_devices(payload: dict) -> list[dict]:
    # Match Task Manager's busiest-engine metric after summing per-process usage.
    engines: dict[str, dict[str, float]] = {}
    for row in payload.get("engines", []):
        name = row.get("Name", "")
        adapter = _WINDOWS_GPU_ID.search(name)
        engine = _WINDOWS_ENGINE_ID.search(name)
        utilization = _number(row.get("UtilizationPercentage"))
        if adapter and engine and utilization is not None:
            usage = engines.setdefault(adapter[0].lower(), {})
            usage[engine[1]] = usage.get(engine[1], 0) + utilization

    memory = {}
    for row in payload.get("memory", []):
        adapter = _WINDOWS_GPU_ID.fullmatch(row.get("Name", ""))
        if adapter:
            memory[adapter[0].lower()] = row

    devices = []
    for index, adapter in enumerate(sorted(engines.keys() | memory.keys()), 1):
        usage = engines.get(adapter)
        counters = memory.get(adapter, {})
        devices.append(
            {
                "id": f"windows-{index}",
                "name": f"GPU {index}",
                "utilizationPercent": min(100, max(usage.values())) if usage else None,
                "dedicatedUsedBytes": _bytes(counters.get("DedicatedUsage")),
                "dedicatedTotalBytes": None,
                "sharedUsedBytes": _bytes(counters.get("SharedUsage")),
                "temperatureC": None,
                "powerW": None,
            }
        )
    return devices


def _gpu_snapshot() -> dict:
    nvidia = shutil.which("nvidia-smi")
    if nvidia:
        try:
            devices = _nvidia_devices(nvidia)
            if devices:
                return {"status": "available", "source": "nvidia", "devices": devices}
        except (OSError, subprocess.SubprocessError):
            pass

    if sys.platform == "win32":
        try:
            output = _run_query(
                [
                    "powershell.exe",
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    _WINDOWS_GPU_QUERY,
                ]
            )
            devices = _windows_devices(json.loads(output))
            if devices:
                return {"status": "available", "source": "windows", "devices": devices}
        except (OSError, subprocess.SubprocessError, ValueError):
            pass

    supported = bool(nvidia or sys.platform == "win32")
    return {
        "status": "unavailable" if supported else "unsupported",
        "source": None,
        "devices": [],
    }


def _collect() -> dict:
    cpu = psutil.cpu_percent(interval=0.15)
    memory = psutil.virtual_memory()
    try:
        disk = psutil.disk_usage(str(paths.WORKSPACE_ROOT))
        workspace_disk = {"freeBytes": disk.free, "totalBytes": disk.total}
    except OSError:
        workspace_disk = None
    gpu = _gpu_snapshot()
    return {
        "sampledAt": datetime.now(UTC).isoformat(),
        "cpuPercent": cpu,
        "memory": {
            "usedBytes": memory.total - memory.available,
            "totalBytes": memory.total,
        },
        "workspaceDisk": workspace_disk,
        "gpu": gpu,
    }


def _snapshot() -> dict:
    global _last_sample, _sample_at
    with _SNAPSHOT_LOCK:
        if _last_sample is None or time.monotonic() - _sample_at >= _SAMPLE_INTERVAL:
            _last_sample = _collect()
            _sample_at = time.monotonic()
        return _last_sample


async def get_resource_monitor(request: Request) -> JSONResponse:
    try:
        loopback = (
            request.client is not None
            and ipaddress.ip_address(request.client.host).is_loopback
        )
    except ValueError:
        loopback = False
    if not loopback:
        return JSONResponse({"status": "disabled"}, status_code=403, headers=_NO_STORE)

    return JSONResponse(await asyncio.to_thread(_snapshot), headers=_NO_STORE)
