"""SolarMonitor.org data adapter, persistent cache, pre-warmer, and telemetry service.

Proxies and caches SolarMonitor.org's static JSON manifests, NOAA active-region
index, multi-wavelength full-disk/region/CHIMERA PNGs, FITS scientific files,
SWPC edited event bulletins, and companion NOAA SWPC real-time telemetry JSONs
(GOES X-ray / Proton / Electron and ACE Plasma / IMF).
"""

from __future__ import annotations

import hashlib
import html
import json
import math
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx

SOLARMONITOR_BASE = "https://solarmonitor.org"
SWPC_BASE = "https://services.swpc.noaa.gov"

_USER_AGENT = "JW-SolarMonitor/1.0"
_TIMEOUT_SECONDS = 25.0
_MAX_JSON_BYTES = 12_000_000
_MAX_IMAGE_BYTES = 10_000_000
_MAX_FITS_BYTES = 40_000_000
_MAX_TEXT_BYTES = 4_000_000

MANIFEST_TODAY_TTL = 120.0
MANIFEST_ARCHIVE_TTL = 12 * 3600.0
REGIONS_INDEX_TTL = 6 * 3600.0
WARNING_TTL = 600.0
EVENTS_TODAY_TTL = 180.0
EVENTS_ARCHIVE_TTL = 24 * 3600.0
ASSET_TODAY_TTL = 600.0
ASSET_ARCHIVE_TTL = 30 * 86400.0
TELEMETRY_TTL = 120.0

FIRST_ARCHIVE_DATE = "19960101"

_DATE_RE = re.compile(r"^(\d{4})(\d{2})(\d{2})$")
_SUB_RE = re.compile(r"^[a-z0-9_]{1,16}$")
_FILE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.\-]{0,127}$")
_TIMESTAMPED_FILE_RE = re.compile(r"_\d{8}_\d{6}")
_HTML_TAG_RE = re.compile(r"<[^>]+>")

_MAX_DISK_CACHE_BYTES = 300 * 1024 * 1024  # 300 MB LRU cap
_DISK_PRUNE_INTERVAL = 600.0

_EMPTY_MANIFEST: dict[str, Any] = {
    "ar_summary": None,
    "na_events": None,
    "ch_summary": None,
    "forecast": None,
    "ar_titles": None,
    "motd": None,
    "issue_time": None,
    "imagemaps": {},
    "thmb": [],
    "fd": {},
    "fits": {},
    "ch": {},
    "pr": {},
    "fd_panels": None,
    "regions": {},
    "smart_count": None,
    "charm_count": None,
}

_PLOT_SPECS: dict[str, dict[str, str]] = {
    "goes-xray": {
        "folder": "pngs",
        "sub": "goes",
        "pattern": "goes_xrays_{date}.png",
        "media_type": "image/png",
        "label": "GOES 软 X 射线通量",
        "live_url": "https://services.swpc.noaa.gov/images/goes-xray-flux.gif",
    },
    "goes-proton": {
        "folder": "pngs",
        "sub": "goes",
        "pattern": "goes_prtns_{date}.png",
        "media_type": "image/png",
        "label": "GOES 高能质子通量",
        "live_url": "https://services.swpc.noaa.gov/images/swx-overview-large.gif",
    },
    "goes-electron": {
        "folder": "pngs",
        "sub": "goes",
        "pattern": "goes_elect_{date}.png",
        "media_type": "image/png",
        "label": "GOES 高能电子通量",
        "live_url": "https://services.swpc.noaa.gov/images/goes-electron-flux.gif",
    },
    "ace-plasma": {
        "folder": "pngs",
        "sub": "ace",
        "pattern": "sace_plasma_{date}.gif",
        "media_type": "image/gif",
        "label": "ACE 太阳风等离子体",
        "live_url": "https://services.swpc.noaa.gov/images/ace-swepam-3-day.gif",
    },
    "ace-mag": {
        "folder": "pngs",
        "sub": "ace",
        "pattern": "sace_bfield_{date}.gif",
        "media_type": "image/gif",
        "label": "ACE 行星际磁场",
        "live_url": "https://services.swpc.noaa.gov/images/ace-mag-3-day.gif",
    },
    "eve-3day": {
        "folder": "pngs",
        "sub": "eve",
        "pattern": "seve_3day_{date}.png",
        "media_type": "image/png",
        "label": "SDO/EVE 3 日极紫外光变",
        "live_url": "https://lasp.colorado.edu/eve/data/quicklook/latest_3day.png",
    },
    "eve-6hr": {
        "folder": "pngs",
        "sub": "eve",
        "pattern": "seve_6hr_{date}.png",
        "media_type": "image/png",
        "label": "SDO/EVE 6 小时极紫外光变",
        "live_url": "https://lasp.colorado.edu/eve/data/quicklook/L0CS/latest_level0cs.png",
    },
}

TELEMETRY_INSTRUMENTS = frozenset(_PLOT_SPECS.keys())


class NotFoundError(ValueError):
    """Raised when an upstream SolarMonitor resource does not exist (404)."""


class _CacheEntry:
    __slots__ = ("error", "fetched", "lock", "value")

    def __init__(self) -> None:
        self.value: Any = None
        self.fetched = 0.0
        self.error: str | None = None
        self.lock = threading.Lock()


_CACHE: dict[str, _CacheEntry] = {}
_CACHE_GUARD = threading.Lock()
_MAX_CACHE_ENTRIES = 512

_HTTP_CLIENT: httpx.Client | None = None
_HTTP_CLIENT_LOCK = threading.Lock()

_PREWARM_POOL = ThreadPoolExecutor(max_workers=3, thread_name_prefix="sm-prewarm")
_PREWARM_SEEN: dict[str, float] = {}
_PREWARM_LOCK = threading.Lock()
_LAST_DISK_PRUNE = 0.0
_DISK_PRUNE_LOCK = threading.Lock()


def _disk_cache_root() -> Path | None:
    override = os.environ.get("JW_SOLARMONITOR_CACHE_DIR")
    if override == "":
        return None
    if override:
        return Path(override)
    return Path.home() / ".cache" / "jw" / "solarmonitor"


def _resolve_proxy() -> str | None:
    for key in ("HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"):
        val = os.environ.get(key, "").strip()
        if val:
            return val
    try:
        proxies = urllib.request.getproxies()
    except Exception:
        return None
    for scheme in ("https", "http", "all"):
        val = (proxies.get(scheme) or "").strip()
        if val and val.startswith(("http://", "https://", "socks")):
            return val
    return None


def _get_http_client() -> httpx.Client:
    global _HTTP_CLIENT
    with _HTTP_CLIENT_LOCK:
        if _HTTP_CLIENT is None or _HTTP_CLIENT.is_closed:
            proxy = _resolve_proxy()
            _HTTP_CLIENT = httpx.Client(
                proxy=proxy,
                timeout=httpx.Timeout(_TIMEOUT_SECONDS, connect=12.0),
                limits=httpx.Limits(
                    max_connections=12,
                    max_keepalive_connections=6,
                    keepalive_expiry=30.0,
                ),
                headers={"User-Agent": _USER_AGENT},
                follow_redirects=True,
                trust_env=False,
            )
        return _HTTP_CLIENT


def _reset_http_client() -> None:
    global _HTTP_CLIENT
    with _HTTP_CLIENT_LOCK:
        if _HTTP_CLIENT is not None and not _HTTP_CLIENT.is_closed:
            try:
                _HTTP_CLIENT.close()
            except Exception:
                pass
        _HTTP_CLIENT = None


def _cached(key: str, ttl: float, loader: Callable[[], Any]) -> Any:
    with _CACHE_GUARD:
        if len(_CACHE) >= _MAX_CACHE_ENTRIES and key not in _CACHE:
            oldest = min(_CACHE, key=lambda k: _CACHE[k].fetched)
            _CACHE.pop(oldest, None)
        entry = _CACHE.setdefault(key, _CacheEntry())
    with entry.lock:
        if entry.value is not None and time.monotonic() - entry.fetched < ttl:
            return entry.value
        try:
            entry.value = loader()
            entry.fetched = time.monotonic()
            entry.error = None
        except NotFoundError:
            raise
        except (OSError, ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
            entry.error = str(exc) or exc.__class__.__name__
            if entry.value is None:
                raise
            entry.fetched = time.monotonic()
        return entry.value


def clear_cache() -> None:
    with _CACHE_GUARD:
        _CACHE.clear()
    with _PREWARM_LOCK:
        _PREWARM_SEEN.clear()


def _open(url: str, limit: int) -> tuple[bytes, str | None]:
    last_exc: Exception | None = None
    for attempt in range(3):
        client = _get_http_client()
        try:
            with client.stream("GET", url) as response:
                if response.status_code == 404:
                    raise NotFoundError(f"not found: {url}")
                if response.status_code >= 500:
                    raise OSError(f"upstream HTTP {response.status_code}: {url}")
                if response.status_code >= 400:
                    raise ValueError(f"upstream HTTP {response.status_code}: {url}")
                chunks: list[bytes] = []
                total = 0
                for chunk in response.iter_bytes():
                    total += len(chunk)
                    if total > limit:
                        raise ValueError(f"upstream response exceeds limit: {url}")
                    chunks.append(chunk)
                ctype = response.headers.get("Content-Type")
                return b"".join(chunks), ctype
        except NotFoundError:
            raise
        except ValueError:
            raise
        except (httpx.HTTPError, OSError) as exc:
            last_exc = OSError(str(exc) or exc.__class__.__name__)
            if isinstance(exc, httpx.RemoteProtocolError):
                _reset_http_client()
        if attempt < 2:
            time.sleep(0.35 * (attempt + 1))
    assert last_exc is not None
    raise last_exc


def utc_today_ymd(now: datetime | None = None) -> str:
    moment = now.astimezone(UTC) if now else datetime.now(UTC)
    return moment.strftime("%Y%m%d")


def default_date(now: datetime | None = None) -> str:
    """Match SolarMonitor's 00:45 UT rollover rule for the default daily view."""
    moment = now.astimezone(UTC) if now else datetime.now(UTC)
    if (moment.hour, moment.minute) < (0, 45):
        moment = moment - timedelta(days=1)
    return moment.strftime("%Y%m%d")


def validate_date(raw: str, *, now: datetime | None = None) -> str:
    cleaned = re.sub(r"[^0-9]", "", raw or "")
    match = _DATE_RE.fullmatch(cleaned)
    if not match:
        raise ValueError(f"invalid SolarMonitor date: {raw!r}")
    year, month, day = (int(part) for part in match.groups())
    try:
        parsed = datetime(year, month, day, tzinfo=UTC)
    except ValueError:
        raise ValueError(f"invalid calendar date: {raw!r}") from None
    first = datetime.strptime(FIRST_ARCHIVE_DATE, "%Y%m%d").replace(tzinfo=UTC)
    moment = now.astimezone(UTC) if now else datetime.now(UTC)
    max_day = moment + timedelta(days=7)
    if parsed < first or parsed > max_day:
        raise ValueError(f"date outside SolarMonitor range: {cleaned}")
    return cleaned


def date_path(date: str) -> str:
    return f"{date[:4]}/{date[4:6]}/{date[6:8]}"


def _is_recent_day(date: str, *, now: datetime | None = None) -> bool:
    moment = now.astimezone(UTC) if now else datetime.now(UTC)
    cutoff = (moment - timedelta(days=1)).strftime("%Y%m%d")
    return date >= cutoff


def is_immutable_asset(
    date: str, filename: str, *, now: datetime | None = None
) -> bool:
    """Timestamped SolarMonitor files and archived days never mutate in place."""
    if _TIMESTAMPED_FILE_RE.search(filename):
        return True
    return date < utc_today_ymd(now)


def _disk_path_for(date: str, folder: str, sub: str, filename: str) -> Path | None:
    root = _disk_cache_root()
    if root is None:
        return None
    return root / date / folder / sub / filename


def _read_disk_cache(path: Path | None, ttl: float) -> bytes | None:
    if path is None:
        return None
    try:
        st = path.stat()
    except OSError:
        return None
    if time.time() - st.st_mtime > ttl:
        return None
    try:
        data = path.read_bytes()
        os.utime(path, None)
        return data
    except OSError:
        return None


def _write_disk_cache(path: Path | None, data: bytes) -> None:
    if path is None:
        return
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(f".{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
        tmp.write_bytes(data)
        os.replace(tmp, path)
    except OSError:
        return
    _maybe_prune_disk_cache()


def _maybe_prune_disk_cache() -> None:
    global _LAST_DISK_PRUNE
    now = time.monotonic()
    with _DISK_PRUNE_LOCK:
        if now - _LAST_DISK_PRUNE < _DISK_PRUNE_INTERVAL:
            return
        _LAST_DISK_PRUNE = now
    root = _disk_cache_root()
    if root is None or not root.exists():
        return
    try:
        entries: list[tuple[float, int, Path]] = []
        total = 0
        for item in root.rglob("*"):
            if item.is_file() and not item.name.startswith("."):
                st = item.stat()
                total += st.st_size
                entries.append((st.st_mtime, st.st_size, item))
        if total <= _MAX_DISK_CACHE_BYTES:
            return
        entries.sort(key=lambda row: row[0])
        target = int(_MAX_DISK_CACHE_BYTES * 0.8)
        for _, size, file_path in entries:
            if total <= target:
                break
            try:
                file_path.unlink(missing_ok=True)
                total -= size
            except OSError:
                continue
    except OSError:
        return


def _prewarm_targets(manifest: dict[str, Any]) -> list[tuple[str, str, str]]:
    """Collect prioritized (folder, sub, filename) assets to warm in background."""
    targets: list[tuple[str, str, str]] = []
    seen: set[tuple[str, str, str]] = set()

    def add(folder: str, sub: str, filename: str | None) -> None:
        if (
            not filename
            or not _SUB_RE.fullmatch(sub)
            or not _FILE_RE.fullmatch(filename)
        ):
            return
        key = (folder, sub, filename)
        if key not in seen:
            seen.add(key)
            targets.append(key)

    thmb = set(manifest.get("thmb") or [])
    fd_panels = manifest.get("fd_panels") or {}
    # Wave 1: all 4 tabs' thumbnails (Tab 1 first so initial screen & tab switches fly).
    for tab_key in ("1", "2", "3", "4"):
        for panel in fd_panels.get(tab_key) or []:
            if not isinstance(panel, dict) or panel.get("state") != "img":
                continue
            ptype = str(panel.get("type") or "")
            thumb_name = f"{ptype}_thumb.png"
            if thumb_name in thmb:
                add("pngs", "thmb", thumb_name)

    # Wave 2: high-value primary full-disk plates & flare probability magnetogram.
    fd = manifest.get("fd") or {}
    for ptype in ("shmi_maglc", "chmi_06173", "saia_00193"):
        fname = fd.get(ptype)
        if isinstance(fname, str):
            add("pngs", ptype[:4], fname)

    pr = manifest.get("pr") or {}
    for ptype in ("shmi_maglc", "gong_maglc"):
        fname = pr.get(ptype)
        if isinstance(fname, str):
            add("pngs", ptype[:4], fname)

    return targets


def _schedule_prewarm(date: str, manifest: dict[str, Any]) -> None:
    if os.environ.get("JW_SOLARMONITOR_DISABLE_PREWARM") == "1":
        return
    now = time.monotonic()
    with _PREWARM_LOCK:
        last = _PREWARM_SEEN.get(date, 0.0)
        if now - last < ASSET_TODAY_TTL:
            return
        _PREWARM_SEEN[date] = now

    targets = _prewarm_targets(manifest)
    if not targets:
        return

    def warm_one(folder: str, sub: str, filename: str) -> None:
        try:
            fetch_asset(date, folder, sub, filename)
        except Exception:
            return

    for folder, sub, filename in targets:
        try:
            _PREWARM_POOL.submit(warm_one, folder, sub, filename)
        except RuntimeError:
            break


def fetch_warning() -> str | None:
    """Fetch SolarMonitor's optional admin warning.txt banner if present."""

    def load() -> str:
        try:
            data, ctype = _open(f"{SOLARMONITOR_BASE}/warning.txt", 64_000)
        except NotFoundError:
            return ""
        if ctype and "html" in ctype.lower():
            return ""
        text = data.decode("utf-8", errors="replace")
        if "<html" in text.lower() and "404" in text:
            return ""
        cleaned = re.sub(r"(?i)<br\s*/?>|</p>", "\n", text)
        cleaned = _HTML_TAG_RE.sub("", cleaned)
        cleaned = html.unescape(cleaned).strip()
        return cleaned

    try:
        result = _cached("sm:warning", WARNING_TTL, load)
    except (OSError, ValueError):
        return None
    return result or None


def fetch_manifest(
    date: str | None = None,
    *,
    now: datetime | None = None,
    prewarm: bool = True,
) -> dict[str, Any]:
    """Load and normalize SolarMonitor's daily manifest JSON."""
    today = utc_today_ymd(now)
    if date:
        resolved = validate_date(date, now=now)
        if resolved == today and (
            (now.astimezone(UTC) if now else datetime.now(UTC)).hour,
            (now.astimezone(UTC) if now else datetime.now(UTC)).minute,
        ) < (0, 45):
            resolved = default_date(now)
    else:
        resolved = default_date(now)

    ttl = (
        MANIFEST_TODAY_TTL
        if _is_recent_day(resolved, now=now)
        else MANIFEST_ARCHIVE_TTL
    )
    url = f"{SOLARMONITOR_BASE}/generated/{date_path(resolved)}/manifest.json"
    disk_path = _disk_path_for(resolved, "meta", "generated", "manifest.json")

    def load() -> dict[str, Any]:
        cached_raw = _read_disk_cache(disk_path, ttl)
        if cached_raw is not None:
            try:
                payload = json.loads(cached_raw)
                if isinstance(payload, dict):
                    merged = dict(_EMPTY_MANIFEST)
                    for key in _EMPTY_MANIFEST:
                        if key in payload and payload[key] is not None:
                            merged[key] = payload[key]
                    return {"has_data": True, "manifest": merged}
            except json.JSONDecodeError:
                pass
        try:
            raw, _ = _open(url, _MAX_JSON_BYTES)
        except NotFoundError:
            return {"has_data": False, "manifest": dict(_EMPTY_MANIFEST)}
        payload = json.loads(raw)
        if not isinstance(payload, dict):
            raise ValueError(f"unexpected manifest payload from {url}")
        _write_disk_cache(disk_path, raw)
        merged = dict(_EMPTY_MANIFEST)
        for key in _EMPTY_MANIFEST:
            if key in payload and payload[key] is not None:
                merged[key] = payload[key]
        return {"has_data": True, "manifest": merged}

    loaded = _cached(f"sm:manifest:{resolved}", ttl, load)
    if prewarm and loaded["has_data"]:
        _schedule_prewarm(resolved, loaded["manifest"])
    warning = fetch_warning() if resolved == today else None
    return {
        "status": "ok",
        "date": resolved,
        "utc_today": today,
        "has_data": loaded["has_data"],
        "warning": warning,
        "source_url": url,
        **loaded["manifest"],
    }


def _regions_index() -> dict[str, str]:
    url = f"{SOLARMONITOR_BASE}/generated/regions.json"

    def load() -> dict[str, str]:
        raw, _ = _open(url, _MAX_JSON_BYTES)
        payload = json.loads(raw)
        if not isinstance(payload, dict):
            raise ValueError(f"unexpected regions index from {url}")
        return {str(k): str(v) for k, v in payload.items()}

    return _cached("sm:regions-index", REGIONS_INDEX_TTL, load)


def _format_region_label(raw: str) -> str:
    return raw.zfill(5) if len(raw) < 5 else raw


def lookup_region(query: str, *, limit: int = 12) -> dict[str, Any]:
    """Search SolarMonitor's complete NOAA active-region index (1996-present)."""
    digits = re.sub(r"[^0-9]", "", query or "")[:10]
    index = _regions_index()
    if not digits:
        recent = sorted(
            index.items(), key=lambda item: (item[1], item[0]), reverse=True
        )[:limit]
        return {
            "status": "ok",
            "query": "",
            "exact": None,
            "matches": [
                {"region": _format_region_label(k), "last_date": v} for k, v in recent
            ],
            "total": len(index),
        }

    exact_key: str | None = None
    if digits in index:
        exact_key = digits
    else:
        num = int(digits)
        for key in index:
            if key.isdigit() and int(key) == num:
                exact_key = key
                break
        if exact_key is None and len(digits) == 4:
            prefixed = f"1{digits}"
            if prefixed in index:
                exact_key = prefixed

    exact = (
        {"region": _format_region_label(exact_key), "last_date": index[exact_key]}
        if exact_key
        else None
    )

    matches: list[tuple[int, str, str]] = []
    for key, last_date in index.items():
        label = _format_region_label(key)
        if key == exact_key:
            priority = 0
        elif label.startswith(digits) or key.startswith(digits):
            priority = 1
        elif label.endswith(digits):
            priority = 2
        elif digits in label:
            priority = 3
        else:
            continue
        matches.append((priority, last_date, label))

    matches.sort(
        key=lambda item: (item[0], -int(item[1]) if item[1].isdigit() else 0, item[2])
    )
    return {
        "status": "ok",
        "query": digits,
        "exact": exact,
        "matches": [
            {"region": label, "last_date": last_date}
            for _, last_date, label in matches[:limit]
        ],
        "total": len(index),
    }


def _guess_media_type(filename: str, upstream_ctype: str | None) -> str:
    lower = filename.lower()
    if lower.endswith(".png"):
        return "image/png"
    if lower.endswith((".jpg", ".jpeg")):
        return "image/jpeg"
    if lower.endswith(".gif"):
        return "image/gif"
    if lower.endswith((".fts.gz", ".fits.gz", ".gz")):
        return "application/gzip"
    if lower.endswith((".fts", ".fits")):
        return "application/fits"
    return upstream_ctype or "application/octet-stream"


def _asset_etag(data: bytes) -> str:
    digest = hashlib.sha1(data, usedforsecurity=False).hexdigest()[:16]
    return f'"{digest}"'


def fetch_asset(
    date: str, folder: str, sub: str, filename: str, *, now: datetime | None = None
) -> dict[str, Any]:
    """Safely proxy & disk-cache one PNG/JPG/GIF/FITS file from SolarMonitor."""
    resolved = validate_date(date, now=now)
    if folder not in {"pngs", "fits"}:
        raise ValueError(f"disallowed asset folder: {folder!r}")
    if not _SUB_RE.fullmatch(sub or ""):
        raise ValueError(f"invalid asset subfolder: {sub!r}")
    if not _FILE_RE.fullmatch(filename or "") or ".." in filename:
        raise ValueError(f"invalid asset filename: {filename!r}")

    encoded_sub = urllib.parse.quote(sub, safe="")
    encoded_file = urllib.parse.quote(filename, safe="")
    url = f"{SOLARMONITOR_BASE}/data/{date_path(resolved)}/{folder}/{encoded_sub}/{encoded_file}"
    limit = _MAX_FITS_BYTES if folder == "fits" else _MAX_IMAGE_BYTES
    immutable = is_immutable_asset(resolved, filename, now=now)
    ttl = ASSET_ARCHIVE_TTL if immutable else ASSET_TODAY_TTL
    disk_path = (
        _disk_path_for(resolved, folder, sub, filename) if folder == "pngs" else None
    )

    def load() -> dict[str, Any]:
        cached_bytes = _read_disk_cache(disk_path, ttl)
        if cached_bytes is not None:
            return {
                "bytes": cached_bytes,
                "media_type": _guess_media_type(filename, None),
                "filename": filename,
                "source_url": url,
                "immutable": immutable,
                "etag": _asset_etag(cached_bytes),
            }
        data, ctype = _open(url, limit)
        if folder == "pngs" and ctype and "html" in ctype.lower():
            raise NotFoundError(f"unexpected HTML for image asset: {url}")
        if folder == "pngs":
            _write_disk_cache(disk_path, data)
        return {
            "bytes": data,
            "media_type": _guess_media_type(filename, ctype),
            "filename": filename,
            "source_url": url,
            "immutable": immutable,
            "etag": _asset_etag(data),
        }

    if folder == "fits":
        return load()
    return _cached(f"sm:asset:{resolved}:{folder}:{sub}:{filename}", ttl, load)


_SWPC_EVENT_RE = re.compile(
    r"^\s*(\d+)\s*([+\-]?)\s+"
    r"(\S+)\s+(\S+)\s+(\S+)\s+"
    r"(\S+)\s+(\S+)\s+(\S+)\s+"
    r"(.*)$"
)
_TRAILING_REG_RE = re.compile(r"^(.*?)\s+(\d{4,5})\s*$")


def parse_swpc_events(raw: str) -> tuple[str | None, list[dict[str, Any]]]:
    """Parse NOAA SWPC edited events text into structured rows."""
    created: str | None = None
    events: list[dict[str, Any]] = []
    for line in raw.splitlines():
        if line.startswith(":Created:"):
            created = line.split(":Created:", 1)[1].strip()
            continue
        stripped = line.strip()
        if not stripped or stripped.startswith(("#", ":")):
            continue
        match = _SWPC_EVENT_RE.match(line)
        if not match:
            continue
        event_id, marker, begin, peak, end, obs, quality, ev_type, rest = match.groups()
        rest = rest.rstrip()
        region: str | None = None
        reg_match = _TRAILING_REG_RE.match(rest)
        if reg_match and len(line) >= 72:
            rest = reg_match.group(1).rstrip()
            region = reg_match.group(2)
        loc_frq = ""
        particulars = ""
        if rest:
            parts = re.split(r"\s{2,}", rest.strip(), maxsplit=1)
            if len(parts) == 2:
                loc_frq, particulars = parts[0].strip(), parts[1].strip()
            else:
                tokens = rest.strip().split(None, 1)
                loc_frq = tokens[0]
                particulars = tokens[1].strip() if len(tokens) > 1 else ""
        events.append(
            {
                "event_id": event_id,
                "marker": marker,
                "begin": begin,
                "max": peak,
                "end": end,
                "obs": obs,
                "quality": quality,
                "type": ev_type,
                "loc_frq": loc_frq,
                "particulars": particulars,
                "region": region,
            }
        )
    return created, events


def fetch_events(date: str, *, now: datetime | None = None) -> dict[str, Any]:
    """Fetch and parse SolarMonitor's archived SWPC edited events bulletin."""
    resolved = validate_date(date, now=now)
    url = (
        f"{SOLARMONITOR_BASE}/data/{date_path(resolved)}/meta/"
        f"noaa_events_raw_{resolved}.txt"
    )
    ttl = EVENTS_TODAY_TTL if _is_recent_day(resolved, now=now) else EVENTS_ARCHIVE_TTL

    def load() -> dict[str, Any]:
        try:
            raw_bytes, ctype = _open(url, _MAX_TEXT_BYTES)
        except NotFoundError:
            return {"available": False, "raw": "", "created": None, "events": []}
        if ctype and "html" in ctype.lower():
            return {"available": False, "raw": "", "created": None, "events": []}
        text = raw_bytes.decode("utf-8", errors="replace")
        created, parsed = parse_swpc_events(text)
        return {
            "available": True,
            "raw": text,
            "created": created,
            "events": parsed,
        }

    loaded = _cached(f"sm:events:{resolved}", ttl, load)
    return {
        "status": "ok",
        "date": resolved,
        "source_url": url,
        **loaded,
    }


def _utc_ms(stamp: str) -> int:
    value = stamp.strip()
    if value.endswith("Z"):
        dt = datetime.fromisoformat(value[:-1]).replace(tzinfo=UTC)
    else:
        dt = datetime.fromisoformat(value)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
    return int(dt.timestamp() * 1000)


def _finite(value: Any, *, positive: bool = False) -> float | None:
    if isinstance(value, (int, float)) and math.isfinite(value):
        if positive and value <= 0:
            return None
        return float(value)
    return None


def _swpc_json(path: str) -> list[dict[str, Any]]:
    url = f"{SWPC_BASE}/{path.lstrip('/')}"

    def load() -> list[dict[str, Any]]:
        raw, _ = _open(url, _MAX_JSON_BYTES)
        payload = json.loads(raw)
        if not isinstance(payload, list):
            raise ValueError(f"unexpected SWPC JSON from {url}")
        return [row for row in payload if isinstance(row, dict)]

    return _cached(f"sm:swpc:{path}", TELEMETRY_TTL, load)


def _build_goes_xray_series(week: bool) -> dict[str, Any]:
    path = f"json/goes/primary/xrays-{7 if week else 1}-day.json"
    rows = _swpc_json(path)
    long_band: dict[int, float | None] = {}
    short_band: dict[int, float | None] = {}
    for row in rows:
        tag = row.get("time_tag")
        if not tag:
            continue
        ms = _utc_ms(str(tag))
        flux = _finite(row.get("flux"), positive=True)
        energy = row.get("energy")
        if energy == "0.1-0.8nm":
            long_band[ms] = flux
        elif energy == "0.05-0.4nm":
            short_band[ms] = flux
    return {
        "scale": "log",
        "unit": "W/m²",
        "series": [
            {
                "id": "long",
                "label": "0.1–0.8 nm（长波）",
                "color": "#dc2626",
                "points": [[t, long_band[t]] for t in sorted(long_band)],
            },
            {
                "id": "short",
                "label": "0.05–0.4 nm（短波）",
                "color": "#2563eb",
                "points": [[t, short_band[t]] for t in sorted(short_band)],
            },
        ],
        "source_url": f"{SWPC_BASE}/{path}",
    }


def _build_goes_proton_series(week: bool) -> dict[str, Any]:
    path = f"json/goes/primary/integral-protons-{7 if week else 3}-day.json"
    rows = _swpc_json(path)
    channels = (
        (">=10 MeV", "#dc2626"),
        (">=50 MeV", "#2563eb"),
        (">=100 MeV", "#16a34a"),
    )
    series = []
    for label, color in channels:
        samples = {
            _utc_ms(str(row["time_tag"])): _finite(row.get("flux"), positive=True)
            for row in rows
            if row.get("energy") == label and row.get("time_tag")
        }
        series.append(
            {
                "id": label,
                "label": label,
                "color": color,
                "points": [[t, samples[t]] for t in sorted(samples)],
            }
        )
    return {
        "scale": "log",
        "unit": "pfu",
        "series": series,
        "source_url": f"{SWPC_BASE}/{path}",
    }


def _build_goes_electron_series(week: bool) -> dict[str, Any]:
    path = f"json/goes/primary/integral-electrons-{7 if week else 3}-day.json"
    rows = _swpc_json(path)
    samples: dict[int, float | None] = {}
    for row in rows:
        tag = row.get("time_tag")
        if not tag:
            continue
        if row.get("energy") not in (None, ">=2 MeV"):
            continue
        samples[_utc_ms(str(tag))] = _finite(row.get("flux"), positive=True)
    return {
        "scale": "log",
        "unit": "particles·cm⁻²·s⁻¹·sr⁻¹",
        "series": [
            {
                "id": "gte2mev",
                "label": "≥2 MeV 高能电子",
                "color": "#0284c7",
                "points": [[t, samples[t]] for t in sorted(samples)],
            }
        ],
        "source_url": f"{SWPC_BASE}/{path}",
    }


def _build_ace_plasma_series() -> dict[str, Any]:
    rows = _swpc_json("json/ace/swepam/ace_swepam_1h.json")
    speed: dict[int, float | None] = {}
    density: dict[int, float | None] = {}
    for row in rows:
        tag = row.get("time_tag")
        if not tag:
            continue
        ms = _utc_ms(str(tag))
        s_val = _finite(row.get("speed"), positive=True)
        d_val = _finite(row.get("dens"), positive=True)
        if s_val is not None and s_val < 5000:
            speed[ms] = round(s_val, 1)
        if d_val is not None and d_val < 500:
            density[ms] = round(d_val, 2)
    return {
        "scale": "linear",
        "unit": "km/s",
        "secondary_unit": "p/cm³",
        "series": [
            {
                "id": "speed",
                "label": "太阳风速度 (km/s)",
                "color": "#ea580c",
                "points": [[t, speed[t]] for t in sorted(speed)],
            },
            {
                "id": "density",
                "label": "质子数密度 (p/cm³)",
                "color": "#0284c7",
                "axis": "secondary",
                "points": [[t, density[t]] for t in sorted(density)],
            },
        ],
        "source_url": f"{SWPC_BASE}/json/ace/swepam/ace_swepam_1h.json",
    }


def _build_ace_mag_series() -> dict[str, Any]:
    rows = _swpc_json("json/ace/mag/ace_mag_1h.json")
    bt: dict[int, float | None] = {}
    bz: dict[int, float | None] = {}
    for row in rows:
        tag = row.get("time_tag")
        if not tag:
            continue
        ms = _utc_ms(str(tag))
        bt_val = _finite(row.get("bt"))
        bz_val = _finite(row.get("gsm_bz"))
        if bt_val is not None and abs(bt_val) < 500:
            bt[ms] = round(bt_val, 2)
        if bz_val is not None and abs(bz_val) < 500:
            bz[ms] = round(bz_val, 2)
    return {
        "scale": "linear",
        "unit": "nT",
        "series": [
            {
                "id": "bt",
                "label": "总磁场 Bt (nT)",
                "color": "#0f172a",
                "points": [[t, bt[t]] for t in sorted(bt)],
            },
            {
                "id": "bz",
                "label": "南向分量 Bz GSM (nT)",
                "color": "#dc2626",
                "points": [[t, bz[t]] for t in sorted(bz)],
            },
        ],
        "source_url": f"{SWPC_BASE}/json/ace/mag/ace_mag_1h.json",
    }


_GOES_BUILDERS: dict[str, Callable[[bool], dict[str, Any]]] = {
    "goes-xray": _build_goes_xray_series,
    "goes-proton": _build_goes_proton_series,
    "goes-electron": _build_goes_electron_series,
}
_ACE_BUILDERS: dict[str, Callable[[], dict[str, Any]]] = {
    "ace-plasma": _build_ace_plasma_series,
    "ace-mag": _build_ace_mag_series,
}


def fetch_plot(
    instrument: str, date: str, *, now: datetime | None = None
) -> dict[str, Any]:
    """Proxy one SolarMonitor archived GOES/ACE/EVE plot image."""
    if instrument not in _PLOT_SPECS:
        raise ValueError(f"unknown telemetry instrument: {instrument!r}")
    resolved = validate_date(date, now=now)
    spec = _PLOT_SPECS[instrument]
    filename = spec["pattern"].format(date=resolved)
    return fetch_asset(resolved, spec["folder"], spec["sub"], filename, now=now)


def fetch_telemetry(
    instrument: str,
    date: str | None = None,
    *,
    week: bool = False,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Return interactive live SWPC time-series (when recent) plus archive plot metadata."""
    if instrument not in _PLOT_SPECS:
        raise ValueError(f"unknown telemetry instrument: {instrument!r}")
    resolved = validate_date(date, now=now) if date else default_date(now)
    spec = _PLOT_SPECS[instrument]
    recent = _is_recent_day(resolved, now=now)

    live_data: dict[str, Any] | None = None
    live_error: str | None = None
    if recent:
        try:
            if instrument in _GOES_BUILDERS:
                live_data = _GOES_BUILDERS[instrument](week)
            elif instrument in _ACE_BUILDERS:
                live_data = _ACE_BUILDERS[instrument]()
        except (OSError, ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
            live_error = str(exc) or exc.__class__.__name__

    plot_filename = spec["pattern"].format(date=resolved)
    archive_source = (
        f"{SOLARMONITOR_BASE}/data/{date_path(resolved)}/"
        f"{spec['folder']}/{spec['sub']}/{plot_filename}"
    )

    return {
        "status": "ok",
        "instrument": instrument,
        "label": spec["label"],
        "date": resolved,
        "is_recent": recent,
        "live": live_data,
        "live_error": live_error,
        "archive_plot_path": f"/api/solarmonitor/plot/{instrument}/{resolved}",
        "archive_source_url": archive_source,
        "external_live_url": spec["live_url"],
        "caption": (
            "GOES 软 X 射线图由 ovsa.njit.edu/flaremon 提供"
            if instrument == "goes-xray" and resolved > "20200515"
            else None
        ),
    }
