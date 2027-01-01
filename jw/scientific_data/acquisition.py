"""Acquisition: fetch local files or allowlisted URLs with a request budget.

Every fetch is bounded by the run policy and by the contract budget, is stored
under a content-addressed name, and leaves either an acquired source or an
explicit failure issue behind. Nothing here parses data; it only moves bytes and
records where they came from.
"""

from __future__ import annotations

import hashlib
import json
import re
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any, Protocol
from urllib.parse import unquote, urljoin, urlsplit
from urllib.request import url2pathname

from jw.data_objects import DataObjects

from .contracts import (
    DataRequirementContract,
    IssueCode,
    IssueSeverity,
    QualityIssue,
    RetrievalState,
    SourceRecord,
    file_digest,
    utc_now,
)
from .policy import AcquisitionPolicy, PolicyDecision
from .sources import SourceCatalog

__all__ = [
    "AcquisitionReport",
    "FetchResult",
    "Fetcher",
    "LocalFileFetcher",
    "acquire",
]

#: Characters reserved by Windows file names; source ids may contain colons.
_UNSAFE_FILENAME = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


@dataclass(frozen=True, slots=True)
class FetchResult:
    """The outcome of one fetch attempt."""

    source_id: str
    url: str
    status: str
    http_status: int = 0
    content_type: str = ""
    path: str = ""
    sha256: str = ""
    size: int = 0
    error: str = ""
    from_cache: bool = False
    final_url: str = ""
    fetched_at: str = ""
    requests: tuple[Mapping[str, Any], ...] = ()
    object_ref: str = ""

    @property
    def ok(self) -> bool:
        return self.status in {"ok", "duplicate_content"}

    def to_dict(self) -> dict[str, Any]:
        return {
            "source_id": self.source_id,
            "url": self.url,
            "status": self.status,
            "http_status": self.http_status,
            "content_type": self.content_type,
            "path": self.path,
            **({"object_ref": self.object_ref} if self.object_ref else {}),
            "sha256": self.sha256,
            "size": self.size,
            "error": self.error,
            "from_cache": self.from_cache,
            "final_url": self.final_url,
            "fetched_at": self.fetched_at,
            "requests": [dict(request) for request in self.requests],
        }


class Fetcher(Protocol):
    """Minimal fetch interface so tests can run without a network."""

    def fetch(self, url: str, *, policy: AcquisitionPolicy) -> tuple[int, bytes, str]:
        """Return ``(status_code, body, content_type)`` for ``url``."""
        ...


class LocalFileFetcher:
    """Read ``file://`` URLs and plain paths from disk."""

    def fetch(self, url: str, *, policy: AcquisitionPolicy) -> tuple[int, bytes, str]:
        path = _local_path(url)
        if not path.exists():
            raise FileNotFoundError(f"no such file: {path}")
        if not path.is_file():
            raise IsADirectoryError(f"not a file: {path}")
        return 200, path.read_bytes(), _content_type(path)


class HttpFetcher:
    """Stream HTTP originals with bounded retries and validator-checked resume."""

    def __init__(self, *, client: Any = None) -> None:
        self._client = client
        self.last_url = ""
        self.requests: list[dict[str, Any]] = []

    def fetch(self, url: str, *, policy: AcquisitionPolicy) -> tuple[int, bytes, str]:
        import httpx  # imported lazily so offline runs never need the transport

        client = self._client or httpx.Client(headers={"user-agent": policy.user_agent})
        started = time.monotonic()
        self.last_url = ""
        self.requests = []
        body = bytearray()
        validator = ""
        redirects = 0
        retries = 0
        try:
            while True:
                decision = policy.allows(url)
                if not decision.allowed or policy.scheme_of(url) not in {
                    "http",
                    "https",
                }:
                    raise ValueError(
                        f"download refused: {decision.reason}; host={decision.host}"
                    )
                remaining = policy.timeout_seconds - (time.monotonic() - started)
                if remaining <= 0:
                    raise TimeoutError("download total deadline reached")
                if len(self.requests) >= policy.max_fetches:
                    raise ValueError("HTTP request budget reached")
                offset = len(body) if validator else 0
                headers = {"accept-encoding": "identity"}
                if offset:
                    headers.update(Range=f"bytes={offset}-", **{"If-Range": validator})
                request = {
                    "url": url,
                    "http_status": 0,
                    "resume_offset": offset,
                    "received_bytes": 0,
                    "error": "",
                }
                self.requests.append(request)
                retry_after = ""
                try:
                    with client.stream(
                        "GET",
                        url,
                        headers=headers,
                        timeout=httpx.Timeout(
                            min(policy.read_timeout_seconds, remaining),
                            connect=min(policy.connect_timeout_seconds, remaining),
                        ),
                        follow_redirects=False,
                    ) as response:
                        self.last_url = str(response.url)
                        request["http_status"] = response.status_code
                        if time.monotonic() - started >= policy.timeout_seconds:
                            raise TimeoutError("download total deadline reached")
                        if response.is_redirect:
                            location = response.headers.get("location", "")
                            if not location:
                                raise ValueError("redirect has no Location")
                            redirects += 1
                            if redirects > 5:
                                raise ValueError("too many redirects")
                            url = urljoin(url, location)
                            body.clear()
                            validator = ""
                            continue
                        if response.status_code == 206:
                            content_range = re.fullmatch(
                                r"bytes (\d+)-(\d+)/(\d+)",
                                response.headers.get("content-range", ""),
                            )
                            if (
                                not offset
                                or content_range is None
                                or int(content_range[1]) != offset
                                or int(content_range[2]) != int(content_range[3]) - 1
                                or response.headers.get("etag") != validator
                                or response.headers.get("content-encoding", "identity")
                                != "identity"
                            ):
                                raise ValueError("invalid resumed response")
                            expected_size = int(content_range[3])
                        else:
                            body.clear()
                            expected_size = None
                            if response.headers.get(
                                "content-encoding", "identity"
                            ) == "identity" and response.headers.get("content-length"):
                                expected_size = int(response.headers["content-length"])
                        if (
                            expected_size is not None
                            and expected_size > policy.max_bytes
                        ):
                            raise ValueError("download body exceeds byte limit")
                        validator = response.headers.get("etag", "")
                        if (
                            response.status_code not in {200, 206}
                            or re.fullmatch(r'"[^"]*"', validator) is None
                            or response.headers.get("content-encoding", "identity")
                            != "identity"
                        ):
                            validator = ""
                        for chunk in response.iter_bytes():
                            if time.monotonic() - started >= policy.timeout_seconds:
                                raise TimeoutError("download total deadline reached")
                            if len(body) + len(chunk) > policy.max_bytes:
                                raise ValueError("download body exceeds byte limit")
                            body.extend(chunk)
                            request["received_bytes"] += len(chunk)
                        if expected_size is not None and len(body) != expected_size:
                            raise httpx.ReadError("incomplete response body")
                        if time.monotonic() - started >= policy.timeout_seconds:
                            raise TimeoutError("download total deadline reached")
                        result = (
                            200
                            if response.status_code == 206
                            else response.status_code,
                            bytes(body),
                            response.headers.get("content-type", ""),
                        )
                        retry_after = response.headers.get("retry-after", "")
                    if (
                        result[0] not in {408, 429, 500, 502, 503, 504}
                        or retries >= policy.max_retries
                        or len(self.requests) >= policy.max_fetches
                    ):
                        return result
                    body.clear()
                    validator = ""
                except (
                    httpx.TimeoutException,
                    httpx.NetworkError,
                    httpx.RemoteProtocolError,
                ) as error:
                    request["error"] = f"{type(error).__name__}: {error}"
                    if (
                        retries >= policy.max_retries
                        or len(self.requests) >= policy.max_fetches
                    ):
                        raise
                except Exception as error:
                    request["error"] = f"{type(error).__name__}: {error}"
                    raise
                delay = max(
                    policy.retry_backoff_seconds * (2**retries),
                    _retry_after_seconds(retry_after),
                )
                if delay >= policy.timeout_seconds - (time.monotonic() - started):
                    raise TimeoutError("download retry exceeds total deadline")
                time.sleep(delay)
                retries += 1
        finally:
            if self._client is None:
                client.close()


def _retry_after_seconds(value: str) -> float:
    try:
        return max(0.0, float(int(value)))
    except (ValueError, OverflowError):
        try:
            deadline = parsedate_to_datetime(value)
            return max(0.0, (deadline - datetime.now(timezone.utc)).total_seconds())
        except (TypeError, ValueError, OverflowError):
            return 0.0


@dataclass(frozen=True, slots=True)
class AcquisitionReport:
    """Everything the acquisition stage learned."""

    catalog: SourceCatalog
    results: tuple[FetchResult, ...] = ()
    issues: tuple[QualityIssue, ...] = ()
    stats: Mapping[str, Any] = field(default_factory=dict)

    @property
    def fetched(self) -> tuple[FetchResult, ...]:
        return tuple(result for result in self.results if result.ok)

    @property
    def failed(self) -> tuple[FetchResult, ...]:
        return tuple(
            result
            for result in self.results
            if result.status not in {"ok", "skipped_budget"}
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "stats": dict(self.stats),
            "results": [result.to_dict() for result in self.results],
            "issues": [issue.issue_id for issue in self.issues],
        }


def acquire(
    catalog: SourceCatalog,
    *,
    policy: AcquisitionPolicy,
    workdir: str | Path,
    workspace: str | Path | None = None,
    fetcher: Fetcher | None = None,
    contract: DataRequirementContract | None = None,
) -> AcquisitionReport:
    """Fetch every pending source the policy allows, within budget."""
    directory = Path(workdir) / "sources"
    objects = DataObjects(Path(workspace)) if workspace is not None else None
    if objects and not directory.resolve().is_relative_to(objects.workspace):
        raise ValueError("acquisition directory escaped the task workspace")
    directory.mkdir(parents=True, exist_ok=True)
    resolved_fetcher = fetcher or _default_fetcher(policy)
    budget = policy.max_fetches
    if contract is not None:
        budget = min(budget, int(contract.budget.get("max_fetches", budget)))

    results: list[FetchResult] = []
    issues: list[QualityIssue] = []
    seen_digests: dict[str, str] = {}
    attempts = 0

    for record in catalog.pending():
        cached = _cached_fetch(record, directory, policy, objects)
        if attempts >= budget and cached is None:
            results.append(
                FetchResult(
                    source_id=record.source_id,
                    url=record.url,
                    status="skipped_budget",
                    error=f"fetch budget of {budget} reached",
                )
            )
            catalog.mark(
                record.source_id,
                RetrievalState.SKIPPED,
                failure_reason=f"fetch_budget_reached:{budget}",
            )
            continue
        decision = policy.allows(record.url or record.canonical_uri)
        if not decision.allowed and cached is None:
            results.append(
                FetchResult(
                    source_id=record.source_id,
                    url=record.url,
                    status="denied",
                    error=decision.reason,
                )
            )
            catalog.mark(
                record.source_id,
                RetrievalState.SKIPPED,
                failure_reason=decision.reason,
                note=f"policy:{decision.reason}",
            )
            issues.append(_policy_issue(record, decision))
            continue
        result = cached or _fetch_one(
            record,
            policy=replace(policy, max_fetches=budget - attempts),
            directory=directory,
            fetcher=resolved_fetcher,
            seen_digests=seen_digests,
            objects=objects,
        )
        if cached is None:
            if isinstance(resolved_fetcher, HttpFetcher):
                requests = tuple(dict(item) for item in resolved_fetcher.requests)
                attempts += len(requests)
                result = replace(
                    result,
                    requests=requests,
                    final_url=result.final_url or resolved_fetcher.last_url,
                )
            else:
                attempts += 1
        if result.ok and objects and Path(result.path).is_relative_to(objects.root):
            result = replace(
                result,
                object_ref=Path(result.path).relative_to(objects.workspace).as_posix(),
            )
        results.append(result)
        if result.ok:
            seen_digests[result.sha256] = result.path
            _cache_fetch(directory, result)
            catalog.mark(
                record.source_id,
                RetrievalState.ACQUIRED,
                local_path=result.path,
                content_sha256=result.sha256,
                size=result.size,
                note=f"acquired:{result.content_type or 'unknown'}",
            )
        else:
            catalog.mark(
                record.source_id,
                RetrievalState.FAILED,
                failure_reason=result.error,
                note="unreadable_source",
            )
            issues.append(_failure_issue(record, result))

    stats: dict[str, Any] = {
        "sources": len(catalog),
        "attempts": attempts,
        "acquired": len([item for item in results if item.ok]),
        "failed": len([item for item in results if item.status == "failed"]),
        "denied": len([item for item in results if item.status == "denied"]),
        "skipped_budget": len(
            [item for item in results if item.status == "skipped_budget"]
        ),
        "duplicate_payloads": len(
            [item for item in results if item.status == "duplicate_content"]
        ),
        "fetch_budget": budget,
        "policy": policy.to_dict(),
    }
    return AcquisitionReport(
        catalog=catalog, results=tuple(results), issues=tuple(issues), stats=stats
    )


def _default_fetcher(policy: AcquisitionPolicy) -> Fetcher:
    return HttpFetcher() if policy.allow_network else LocalFileFetcher()


def _fetch_one(
    record: SourceRecord,
    *,
    policy: AcquisitionPolicy,
    directory: Path,
    fetcher: Fetcher,
    seen_digests: dict[str, str],
    objects: DataObjects | None,
) -> FetchResult:
    """Fetch one source and store it under a content-addressed name."""
    url = record.url or record.canonical_uri
    try:
        status, body, content_type = fetcher.fetch(url, policy=policy)
    except Exception as error:  # a fetch failure must never abort the run
        return FetchResult(
            source_id=record.source_id,
            url=url,
            status="failed",
            error=f"{type(error).__name__}: {error}",
        )
    if status >= 400:
        failure_path = ""
        failure_digest = ""
        if body:
            failure_digest = _digest(body)
            failures = directory.parent / "failures"
            failures.mkdir(parents=True, exist_ok=True)
            target = (
                failures
                / f"{_filename_stem(record.source_id)}__{failure_digest[7:19]}.bin"
            )
            if not target.exists():
                target.write_bytes(body)
            failure_path = str(target)
        return FetchResult(
            source_id=record.source_id,
            url=url,
            status="failed",
            http_status=status,
            path=failure_path,
            sha256=failure_digest,
            content_type=content_type,
            size=len(body),
            final_url=str(getattr(fetcher, "last_url", "") or url),
            fetched_at=utc_now(),
            error=f"http_{status}",
        )
    if len(body) > policy.max_bytes:
        return FetchResult(
            source_id=record.source_id,
            url=url,
            status="failed",
            http_status=status,
            size=len(body),
            error=f"too_large:{len(body)}>{policy.max_bytes}",
        )
    digest = _digest(body)
    if digest in seen_digests:
        return FetchResult(
            source_id=record.source_id,
            url=url,
            status="duplicate_content",
            http_status=status,
            sha256=digest,
            size=len(body),
            path=seen_digests[digest],
            from_cache=True,
            content_type=content_type,
            final_url=str(getattr(fetcher, "last_url", "") or url),
            fetched_at=utc_now(),
        )
    target = directory / (
        f"{_filename_stem(record.source_id)}__"
        f"{digest[7:19]}{_extension(url, content_type)}"
    )
    existed = target.exists()
    if existed and _digest(target.read_bytes()) != digest:
        return FetchResult(
            source_id=record.source_id,
            url=url,
            status="failed",
            path=str(target),
            error="stored original hash changed; use a new run_id to preserve the changed evidence",
        )
    if objects is not None:
        try:
            target, existed = objects.put(body, digest[7:], target.suffix)
        except (OSError, ValueError, TimeoutError) as exc:
            return FetchResult(
                source_id=record.source_id, url=url, status="failed", error=str(exc)
            )
    elif not existed:
        target.write_bytes(body)
    seen_digests[digest] = str(target)
    return FetchResult(
        source_id=record.source_id,
        url=url,
        status="ok",
        http_status=status,
        content_type=content_type,
        path=str(target),
        sha256=digest,
        size=len(body),
        from_cache=existed,
        final_url=str(getattr(fetcher, "last_url", "") or url),
        fetched_at=utc_now(),
    )


def _cached_fetch(
    record: SourceRecord,
    directory: Path,
    policy: AcquisitionPolicy,
    objects: DataObjects | None,
) -> FetchResult | None:
    """Reuse only this run's verified cache entries, including legacy originals."""
    if urlsplit(record.url or record.canonical_uri).scheme not in {"http", "https"}:
        return None
    try:
        entries = json.loads(
            (directory.parent / "acquisition_cache.json").read_text(encoding="utf-8")
        )
        if not isinstance(entries, dict):
            return None
        item = entries.get(record.url or record.canonical_uri)
        if not isinstance(item, dict):
            return None
        if objects and item.get("object_ref"):
            path = objects.resolve_ref(item["object_ref"], item["sha256"])
            if path.stat().st_size > policy.max_bytes:
                return None
            objects.verify(item["sha256"][7:], path.suffix)
        else:
            # Keep previously issued receipts and offline caches readable.
            path = Path(item["path"]).resolve()
            if (
                not path.is_relative_to(directory.resolve())
                or path.stat().st_size > policy.max_bytes
                or _digest(path.read_bytes()) != item["sha256"]
            ):
                return None
        return FetchResult(
            source_id=record.source_id,
            url=record.url or record.canonical_uri,
            status="ok",
            http_status=int(item.get("http_status", 200)),
            content_type=str(item.get("content_type", "")),
            path=str(path),
            sha256=item["sha256"],
            size=path.stat().st_size,
            from_cache=True,
            final_url=str(item.get("final_url", "")),
            fetched_at=str(item.get("fetched_at", "")),
        )
    except (OSError, ValueError, TypeError, KeyError):
        return None


def _cache_fetch(directory: Path, result: FetchResult) -> None:
    from filelock import FileLock

    path = directory.parent / "acquisition_cache.json"
    with FileLock(str(path) + ".lock"):
        try:
            entries = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            entries = {}
        entries[result.url] = result.to_dict()
        temporary = path.with_suffix(".tmp")
        temporary.write_text(
            json.dumps(entries, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        temporary.replace(path)


def _digest(body: bytes) -> str:
    return "sha256:" + hashlib.sha256(body).hexdigest()


def _filename_stem(source_id: str) -> str:
    """Turn a ``src:local:001`` style id into a name Windows will accept.

    Colons and the other reserved characters are legal in a URL but not in a
    Windows file name, so the content-addressed store replaces them.
    """
    cleaned = _UNSAFE_FILENAME.sub("_", source_id)
    return cleaned.rstrip(" .") or "source"


_KNOWN_SUFFIXES = frozenset(
    {
        "csv",
        "tsv",
        "txt",
        "dat",
        "tab",
        "json",
        "jsonl",
        "md",
        "markdown",
        "html",
        "htm",
        "pdf",
        "xlsx",
        "xls",
        "zip",
        "fits",
        "fit",
        "png",
        "jpg",
        "jpeg",
    }
)


def _extension(url: str, content_type: str) -> str:
    if url.lower().startswith("file:"):
        candidate = _local_path(url)
    else:
        candidate = Path(unquote(urlsplit(url).path))
    suffix = candidate.suffix.lstrip(".").lower()
    # arXiv-style URLs end in an identifier, not a suffix: "/pdf/1205.3828"
    # would otherwise be stored as ".3828" and never reach a reader.
    if suffix in _KNOWN_SUFFIXES:
        return f".{suffix}"
    hinted = {
        "text/csv": ".csv",
        "text/tab-separated-values": ".tsv",
        "text/html": ".html",
        "application/json": ".json",
        "application/pdf": ".pdf",
        "image/png": ".png",
        "image/jpeg": ".jpg",
    }.get(content_type.split(";")[0].strip().lower(), "")
    return hinted or ".bin"


def _local_path(url: str) -> Path:
    if url.startswith("file://"):
        legacy = unquote(url[len("file://") :])
        if re.match(r"^[A-Za-z]:[/\\]", legacy):
            return Path(legacy)
        parsed = urlsplit(url)
        if parsed.netloc not in {"", "localhost"}:
            raise ValueError("remote file shares are not supported")
        return Path(url2pathname(parsed.path))
    return Path(unquote(url))


def _content_type(path: Path) -> str:
    return {
        ".csv": "text/csv",
        ".tsv": "text/tab-separated-values",
        ".html": "text/html",
        ".htm": "text/html",
        ".md": "text/markdown",
        ".json": "application/json",
        ".jsonl": "application/jsonl",
        ".pdf": "application/pdf",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
    }.get(path.suffix.lower(), "application/octet-stream")


def _policy_issue(record: SourceRecord, decision: PolicyDecision) -> QualityIssue:
    """A refused fetch is a policy finding, not a silent skip."""
    return QualityIssue(
        issue_id=f"issue:acquisition:source_host_denied:{record.source_id}",
        code=IssueCode.SOURCE_HOST_DENIED,
        severity=IssueSeverity.ERROR,
        stage="acquisition",
        subject={"source_id": record.source_id, "host": decision.host},
        detail=(
            f"{record.url or record.canonical_uri} was not fetched because "
            f"{decision.reason.replace('_', ' ')}."
        ),
        evidence=decision.to_dict(),
        proposed_action="Either allow this host explicitly or confirm the gap.",
    )


def _failure_issue(record: SourceRecord, result: FetchResult) -> QualityIssue:
    return QualityIssue(
        issue_id=f"issue:acquisition:unreadable_source:{record.source_id}",
        code=IssueCode.UNREADABLE_SOURCE,
        severity=IssueSeverity.ERROR,
        stage="acquisition",
        subject={"source_id": record.source_id, "url": result.url},
        detail=f"{result.url} could not be read: {result.error}.",
        evidence=result.to_dict(),
        proposed_action="Retry the fetch or replace this source with another copy.",
    )


def verify_sources(
    catalog: SourceCatalog, *, workdir: str | Path | None = None
) -> tuple[str, ...]:
    """Check that every acquired file is still on disk with its recorded digest.

    Returns the ids of sources whose bytes changed, which the reproducibility
    report must surface.
    """
    drifted: list[str] = []
    for record in catalog.to_records():
        if record.retrieval is not RetrievalState.ACQUIRED or not record.local_path:
            continue
        path = Path(record.local_path)
        if not path.exists():
            drifted.append(record.source_id)
            continue
        if record.content_sha256 and file_digest(path) != record.content_sha256:
            drifted.append(record.source_id)
    return tuple(drifted)


def source_texts(catalog: SourceCatalog) -> dict[str, str]:
    """Map source id to local path for the extraction stage."""
    return {
        record.source_id: record.local_path
        for record in catalog.acquired()
        if record.local_path
    }


def describe_acquisition(report: AcquisitionReport) -> Sequence[str]:
    """One line per fetch, for the report appendix."""
    lines: list[str] = []
    for result in report.results:
        state = result.status
        detail = result.error or result.sha256 or ""
        lines.append(f"- `{result.source_id}` {state}: {detail}".rstrip())
    return tuple(lines)
