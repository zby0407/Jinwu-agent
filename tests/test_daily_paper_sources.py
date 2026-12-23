from __future__ import annotations

import io
import json
from datetime import date
from types import SimpleNamespace
from urllib.error import HTTPError
from urllib.parse import parse_qsl, urlsplit

import pytest

from jw import daily_paper_sources as sources

TODAY = date(2026, 3, 5)


@pytest.fixture
def http(monkeypatch):
    monkeypatch.setattr(sources, "credential_value", lambda provider: "")
    replies = []
    calls = []

    def urlopen(request, timeout):
        url = urlsplit(request.full_url)
        calls.append((url.hostname, url.path, dict(parse_qsl(url.query)), timeout))
        if not replies:
            pytest.fail("Unexpected request")
        reply = replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        if isinstance(reply, list):
            reply = json.dumps({"results": reply})
        return io.BytesIO(reply.encode())

    monkeypatch.setattr(sources.urllib.request, "urlopen", urlopen)
    yield replies, calls
    assert not replies
    assert all(0 < call[3] <= 8 for call in calls)


def _feed(*ids):
    entries = "".join(
        f"""<entry>
          <id>http://arxiv.org/abs/{arxiv_id}</id>
          <title> Solar
          flare prediction </title>
          <summary>A new model</summary>
          <published>2026-03-04T12:00:00Z</published>
          <author><name>Author One</name></author>
          <category term="astro-ph.SR"/>
        </entry>"""
        for arxiv_id in ids
    )
    return f'<feed xmlns="http://www.w3.org/2005/Atom">{entries}</feed>'


def _work(number, journal="S1", **extra):
    return {
        "id": f"https://openalex.org/W{number}",
        "display_name": f"Solar paper {number}",
        "publication_date": "2026-03-05",
        "publication_year": 2026,
        "primary_location": {
            "source": {
                "id": f"https://openalex.org/{journal}",
                "display_name": "Solar",
            },
        },
        **extra,
    }


def test_arxiv_first_filters_history_and_versions_before_limit(http):
    replies, calls = http
    replies.append(_feed("2603.00001v2", "2603.00002v1", "2603.00002v2", "2603.00003"))
    seen = {"arxiv:2603.00001"}
    papers, attempted, errors = sources.collect_papers(
        {"topics": ["solar flare", "sunspot"], "limit": 2, "days": 7}, TODAY, seen
    )
    assert seen == {"arxiv:2603.00001"}
    assert not errors
    assert attempted == ["arxiv"]
    assert [p["id"] for p in papers] == ["arxiv:2603.00002v1", "arxiv:2603.00003"]
    assert papers[0]["authors"] == ["Author One"]
    assert papers[0]["categories"] == ["astro-ph.SR"]
    assert papers[0]["title"] == "Solar flare prediction"
    assert papers[0]["published"] == "2026-03-04"
    host, path, params, _ = calls[0]
    assert (host, path) == ("export.arxiv.org", "/api/query")
    assert params["search_query"] == 'all:"solar flare" OR all:sunspot'
    assert 2 < int(params["max_results"]) <= 100


def test_only_advanced_query_never_opens_unfiltered_search(http):
    replies, calls = http
    replies.append(_feed())
    query = 'cat:astro-ph.SR AND ti:"solar flare"'
    assert sources.collect_papers({"query": query}, TODAY, set()) == ([], ["arxiv"], [])
    assert calls[0][2]["search_query"] == query


@pytest.mark.parametrize(
    "first", [_feed(), _feed("2603.00001"), TimeoutError("private")]
)
def test_empty_filtered_or_failed_arxiv_falls_back_to_topics(http, first):
    replies, calls = http
    replies.extend([first, [_work(1, doi="https://doi.org/10.1000/AB")]])
    papers, attempted, errors = sources.collect_papers(
        {
            "query": "cat:astro-ph.SR",
            "topics": ["solar", "stellar"],
            "exclude": ["NEW MODEL"],
        },
        TODAY,
        set(),
    )
    assert attempted == ["arxiv", "openalex"]
    assert bool(errors) == isinstance(first, Exception)
    assert "private" not in str(errors)
    assert [p["id"] for p in papers] == ["doi:10.1000/ab"]
    assert calls[0][2]["search_query"] == "cat:astro-ph.SR"
    assert calls[1][2]["search"] == '"solar" OR "stellar"'
    assert "filter" not in calls[1][2]


def test_journal_resolution_and_secondary_source_check(http):
    replies, calls = http
    replies.extend(
        [
            [
                {"id": "S10", "display_name": "Solar Physics Letters"},
                {"id": "https://openalex.org/S1", "display_name": "Solar Physics"},
            ],
            [
                {"id": "S11", "issn": ["1234-5678"]},
                {"id": "S2", "issn": ["1234-567X"]},
            ],
            [
                _work(1, "S10"),
                _work(2, "S11"),
                _work(3, primary_location=None),
                _work(4, "S1"),
                _work(5, "S2"),
                _work(6, "S3"),
            ],
        ]
    )
    papers, attempted, errors = sources.collect_papers(
        {"journals": ["solar  physics", "1234567x", "s3"], "query": "cat:astro-ph.SR"},
        TODAY,
        set(),
    )
    assert not errors
    assert attempted == ["openalex"]
    assert [c[1] for c in calls] == ["/sources", "/sources", "/works"]
    assert calls[1][2]["filter"] == "issn:1234-567X"
    assert "search" not in calls[2][2]
    assert calls[2][2]["filter"] == "primary_location.source.id:S1|S2|S3"
    assert [p["journal_id"] for p in papers] == ["S1", "S2", "S3"]
    assert papers[0]["journal"] == "Solar"


def test_journal_partial_failures_and_no_leak(http):
    replies, calls = http
    replies.extend([OSError("private"), [], [_work(1, "S2")]])
    papers, attempted, errors = sources.collect_papers(
        {
            "journals": ["Secret Journal", "Unknown", "S2"],
            "topics": ["solar"],
            "query": "private",
        },
        TODAY,
        set(),
    )
    assert attempted == ["openalex"]
    assert len(errors) == 2
    assert "private" not in str(errors)
    assert "Secret Journal" not in str(errors)
    assert len(papers) == 1
    assert calls[-1][2]["search"] == '"solar"'
    assert calls[-1][2]["filter"] == "primary_location.source.id:S2"


def test_journals_without_unique_matches_never_fetch_works(http):
    replies, calls = http
    replies.extend(
        [
            [{"id": "S11", "display_name": "Solar Letters"}],
            [
                {"id": "S1", "display_name": "Stars"},
                {"id": "S2", "display_name": "Stars"},
            ],
            [{"id": "S9", "issn_l": "1234-1234"}],
        ]
    )
    papers, attempted, errors = sources.collect_papers(
        {"topics": ["solar"], "journals": ["Solar", "Stars", "2222-2222"]}, TODAY, set()
    )
    assert not papers
    assert len(errors) == 3
    assert attempted == ["openalex"]
    assert all(c[1] == "/sources" for c in calls)


def test_journal_lookup_budget_preserves_direct_ids(monkeypatch, http):
    replies, calls = http
    times = iter([0, 7, 9])
    monkeypatch.setattr(sources, "time", SimpleNamespace(monotonic=times.__next__))
    replies.extend([TimeoutError(), [_work(1, "S99")]])
    papers, attempted, errors = sources.collect_papers(
        {"journals": ["First", "Second", "S99"]}, TODAY, set()
    )
    assert attempted == ["openalex"]
    assert len(errors) == 2
    assert len(papers) == 1
    assert calls[0][3] == 1
    assert calls[1][2]["filter"] == "primary_location.source.id:S99"


def test_wrong_primary_source_never_backfills_from_other_sources(http):
    replies, calls = http
    replies.append([_work(1, "S123"), _work(2, primary_location=None)])
    assert sources.collect_papers(
        {"journals": ["S12"], "topics": ["solar"]}, TODAY, set()
    ) == ([], ["openalex"], [])
    assert [c[1] for c in calls] == ["/works"]


def test_openalex_applies_filters_before_limit_and_checks_returned_dates(http):
    replies, calls = http
    replies.append(
        [
            _work(1, publication_date="2026-02-26"),
            _work(2, publication_date="2026-03-06"),
            _work(3, publication_date=None),
            _work(4, display_name="Systematic REVIEW"),
            _work(
                5, abstract_inverted_index={"review": [2], "A": [0], "literature": [1]}
            ),
            _work(6, doi="https://doi.org/10.1234/ABC"),
            _work(
                7,
                publication_date="2026-02-27",
                abstract_inverted_index={"day": [1], "First": [0]},
            ),
            _work(8),
        ]
    )
    papers, _, errors = sources.collect_papers(
        {
            "journals": ["S1"],
            "days": 7,
            "exclude": ["systematic", "Literature Review"],
            "limit": 1,
        },
        TODAY,
        sources.paper_keys({"source_id": "doi:10.1234/abc"}),
    )
    assert not errors
    assert [p["id"] for p in papers] == ["openalex:W7"]
    assert papers[0]["abstract"] == "First day"
    assert calls[0][2]["filter"] == (
        "primary_location.source.id:S1,from_publication_date:2026-02-27,"
        "to_publication_date:2026-03-05"
    )


def test_unlimited_date_and_empty_history_still_deduplicate_within_issue(http):
    replies, calls = http
    replies.append([_work(1, publication_date="1980-01-01"), _work(1), _work(2)])
    papers, _, errors = sources.collect_papers(
        {"journals": ["S1"], "limit": 30, "days": 0, "deduplicate": False}, TODAY, set()
    )
    assert not errors
    assert [p["id"] for p in papers] == ["openalex:W1", "openalex:W2"]
    assert int(calls[0][2]["per-page"]) <= 100


def test_provider_failures_return_only_display_safe_errors(http):
    replies, _ = http
    replies.extend(["<broken", OSError("private")])
    papers, attempted, errors = sources.collect_papers(
        {"topics": ["solar"]}, TODAY, set()
    )
    assert attempted == ["arxiv", "openalex"]
    assert not papers
    assert len(errors) == 2
    assert "private" not in str(errors)
    assert "broken" not in str(errors)


def test_openalex_key_only_reaches_provider_and_never_delivery(http, monkeypatch):
    monkeypatch.setattr(sources, "credential_value", lambda provider: "mock-value")
    replies, calls = http
    replies.extend([_feed(), HTTPError("mock-url", 403, "mock-value", {}, None)])
    result = sources.collect_papers({"topics": ["solar"]}, TODAY, set())
    assert "api_key" not in calls[0][2]
    assert calls[1][2]["api_key"] == "mock-value"
    assert "拒绝访问" in result[2][0]
    assert "mock-value" not in str(result)


@pytest.mark.parametrize(
    ("previous", "current"),
    [
        ({"id": "DOI:10.1000/a"}, {"doi": "https://dx.doi.org/10.1000/A"}),
        ({"url": "https://arxiv.org/abs/2603.12345v2"}, {"arxiv_id": "2603.12345"}),
        (
            {"id": "arxiv:astro-ph/9901234v1"},
            {"pdf_url": "https://arxiv.org/pdf/astro-ph/9901234v2.pdf"},
        ),
        ({"doi": "10.48550/arXiv.2603.00001"}, {"arxiv_id": "2603.00001v3"}),
        ({"id": "openalex:W12"}, {"url": "https://openalex.org/W12"}),
        ({"source_id": "legacy-id"}, {"id": "legacy-id"}),
    ],
)
def test_legacy_paper_keys(previous, current):
    assert sources.paper_keys(previous) & sources.paper_keys(current)
    assert not sources.paper_keys({})
