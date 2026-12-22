"""Research questions and provisional readings, never a Wiki promotion path."""

from __future__ import annotations

import hashlib
import http.client
import json
import re
import unicodedata
import zlib
from typing import Any

from . import fts, literature
from .contracts import QUOTE_MAX_WORDS, quote_is_grounded
from .inquiry_intent import InquiryIntent
from .literature_identity import focus_key
from .store import KnowledgeStore, utc_now


_PUBLIC_WORDS = frozenset(
    """
solar stellar sun stars sunspot sunspots cycle cycles activity magnetic field fields
flux transport meridional circulation polar polarity precursor precursors reversal
dipole dynamo helicity emergence diffusion prediction forecasts forecasting forecast
flare flares active region regions coronal corona mass ejection ejections cme
wind heliosphere heliospheric plasma shock shocks energetic particles proton electron
geomagnetic storms storm magnetosphere ionosphere radiation space weather cosmic rays
photosphere chromosphere chromospheric photospheric prominence filament eruption
jets loop loops heating cooling damping oscillations oscillation kink seismology
waves wave alfven alfvenic acoustic modes turbulence reconnection resistivity
scattering rotation differential density temperature velocity energy acceleration
radio burst bursts microwave xray ultraviolet spectroscopy spectral line emission
absorption inversion polarization doppler imaging magnetogram magnetograms vector
longitudinal magnetograph calibration instrument noise resolution cadence uncertainty
bias drift saturation projection angle ambiguity sensitivity detection observations
time series split validation verification hindcast hindcasts baseline skill scores
evaluation performance reliability probability statistics sample selection imbalance
cross machine learning deep neural network models model simulations simulation
data dataset catalog survey observations hmi sdo mdi soho gong wso goes huairou
""".split()
)


def _register(store, origin, question, prior, focus, entry_id=None, impact_id=None):
    store._conn.execute(
        "INSERT OR IGNORE INTO lit_inquiries "
        "(origin,question,prior,focus,entry_id,impact_id,created_at) VALUES (?,?,?,?,?,?,?)",
        (origin, question, prior, focus, entry_id, impact_id, utc_now()),
    )
    return store._conn.execute(
        "SELECT id FROM lit_inquiries WHERE origin=?", (origin,)
    ).fetchone()[0]


def discover_inquiries(store: KnowledgeStore) -> list[int]:
    """Reuse questions from traceable runs and grounded impacts, including old DBs."""
    with store.locked(), store._conn:
        runs = store._conn.execute("""
            SELECT e.id, json_extract(e.provenance,'$.claim_substance.primary_question') AS question,
                   json_extract(e.content,'$.statement') AS observation
            FROM entries e WHERE e.source_type='historical_run'
            AND (e.type='counterexample' OR (e.type='finding' AND json_extract(e.content,'$.uncertainty')<>''))
            AND e.status IN ('candidate','canonical') AND question<>'' AND observation<>''
            AND EXISTS (SELECT 1 FROM entry_reproduction_evidence r WHERE r.entry_id=e.id)
            AND NOT EXISTS (SELECT 1 FROM lit_inquiries WHERE origin='run:'||e.id)
            ORDER BY e.rowid DESC LIMIT 3
        """).fetchall()
        ids = [
            _register(
                store,
                "run:" + r["id"],
                r["question"][:400],
                r["observation"][:400],
                r["question"][:200],
                r["id"],
            )
            for r in runs
        ]
        impacts = store._conn.execute("""
            SELECT i.id,i.entry_id,i.scope FROM lit_entry_impacts i
            WHERE i.status='proposed' AND i.relation IN ('needs_check','contradicts','qualifies','extends')
            AND json_extract(i.scope,'$.question')<>''
            AND NOT EXISTS (SELECT 1 FROM lit_inquiries WHERE origin='impact:'||i.id)
            ORDER BY i.id DESC LIMIT 3
        """).fetchall()
        for i in impacts:
            scope = json.loads(i["scope"])
            question = str(scope["question"])[:400]
            ids.append(
                _register(
                    store,
                    f"impact:{i['id']}",
                    question,
                    str(scope.get("prior") or "")[:400],
                    scope.get("watch_phrase") or question[:200],
                    i["entry_id"],
                    i["id"],
                )
            )
    return ids


def _current(store, ref):
    row = store.get_lit_source(ref["source_id"])
    if (
        not row
        or row["revision"] != ref["revision"]
        or row["family_id"] != ref["family_id"]
        or row["is_retracted"]
        or bool(row["is_refereed"]) != bool(ref["is_refereed"])
    ):
        return None
    if store._conn.execute(
        "SELECT 1 FROM lit_sources WHERE family_id=? AND is_retracted=1 "
        "UNION ALL SELECT 1 FROM lit_delta_events WHERE family_id=? AND event_type='source_retracted' LIMIT 1",
        (row["family_id"], row["family_id"]),
    ).fetchone():
        return None
    return row


def _review_metadata(source):
    if source["is_refereed"]:
        return {"is_refereed": True, "review_status": "provider_confirmed"}
    return {"is_refereed": None, "review_status": "unknown"}


def _latest(store, inquiry_id):
    row = store._conn.execute(
        "SELECT * FROM lit_inquiry_rounds WHERE inquiry_id=? AND assessment IS NOT NULL ORDER BY id DESC LIMIT 1",
        (inquiry_id,),
    ).fetchone()
    if not row:
        return {}
    assessment = json.loads(row["assessment"])
    for ref in assessment["readings"]:
        source = _current(store, ref)
        if not source:
            return {
                "status": "reopen",
                "next_check": "证据已改版或同族有撤稿，停用旧综合，重新核对版本与原引。",
            }
        if "visible_chars" not in ref and len(source["abstract"].encode()) > 700:
            return {
                "status": "reopen",
                "next_check": "旧回合可能截断摘要，重新检查后段条件和反证。",
            }
        ref.update(_review_metadata(source))
        if ref["review_status"] == "unknown":
            ref["quality"] = "".join(
                part
                for part in re.split(r"(?<=[。！？；，])|(?<=[.!?;,])\s+", ref["quality"])
                if not re.search(
                    r"同行评|审稿|评审|peer[- ]review|refereed", part, re.I
                )
            )
    return assessment


def _related(row, query):
    if (
        row["question"].casefold() in query.casefold()
        or row["focus"].casefold() in query.casefold()
    ):
        return True
    terms = literature._significant_terms(row["focus"])
    overlap = terms & literature._significant_terms(query)
    return len(overlap) >= 2 and len(overlap) >= len(terms) * 0.6


def _request_key(text):
    normalized = " ".join(text[:4200].split()).casefold()
    return hashlib.sha256(normalized.encode()).hexdigest()


def _tokens(text):
    normalized = unicodedata.normalize("NFKD", text.casefold())
    folded = "".join(c for c in normalized if not unicodedata.combining(c))
    words = fts.tokenize(folded.replace("-", " ")).split()
    return {
        w.strip(".") for w in words if len(w.strip(".")) >= (3 if w.isascii() else 2)
    } - {
        "and",
        "are",
        "both",
        "can",
        "does",
        "for",
        "from",
        "how",
        "that",
        "the",
        "this",
        "what",
        "when",
        "which",
        "with",
        "would",
        "could",
        "show",
        "test",
        "using",
    }


def _bind_request(store, inquiry_id, request, *, new):
    """Index only a local digest and terms already present in the derived question."""
    item = store._conn.execute(
        "SELECT question,focus FROM lit_inquiries WHERE id=?", (inquiry_id,)
    ).fetchone()
    original = _tokens(request)
    shared = original & _tokens(item["question"])
    focus = original & _tokens(item["focus"])
    concepts = InquiryIntent(request).shared_concepts(
        item["question"] + " " + item["focus"]
    )
    if len(original) < 2 or (not new and len(shared | focus) < 2 and not concepts):
        return
    groups = [[concepts, concepts]] if len(concepts) >= 4 else []
    for ascii_only in (True, False):
        terms = {w for w in shared | focus if w.isascii() == ascii_only}
        if len(terms) >= 4 and len(terms & shared) >= 2:
            core = terms & shared & focus
            if len(core) < 4:
                core = terms & shared
            groups.append([sorted(core), sorted(terms)])
    store._conn.execute(
        "INSERT OR IGNORE INTO lit_inquiry_bindings(request_key,inquiry_id,anchors) VALUES (?,?,?)",
        (_request_key(request), inquiry_id, json.dumps(groups, ensure_ascii=False)),
    )


def matching_inquiries(conn, query, entry_ids=(), *, research_question=""):
    request = research_question or query
    intent = InquiryIntent(request[:4200])
    seen = set()
    mismatches = set()
    if (
        request
        and conn.execute(
            "SELECT 1 FROM sqlite_master WHERE name='lit_inquiry_bindings'"
        ).fetchone()
    ):
        for item in conn.execute(
            "SELECT i.* FROM lit_inquiry_bindings b JOIN lit_inquiries i ON i.id=b.inquiry_id "
            "WHERE b.request_key=? ORDER BY i.id DESC LIMIT 10",
            (_request_key(request),),
        ):
            seen.add(item["id"])
            yield item
        tokens = _tokens(intent.positive)
        for binding in conn.execute(
            "SELECT inquiry_id,anchors FROM lit_inquiry_bindings ORDER BY rowid DESC LIMIT 100"
        ):
            if binding["inquiry_id"] in seen:
                continue
            groups = json.loads(binding["anchors"])
            decisions = [intent.match(terms) for _, terms in groups]
            if True not in decisions and False in decisions:
                mismatches.add(binding["inquiry_id"])
                continue
            if True in decisions or any(
                set(core) <= tokens
                and len(tokens.intersection(terms)) >= max(4, 0.8 * len(terms))
                for core, terms in groups
            ):
                seen.add(binding["inquiry_id"])
                yield conn.execute(
                    "SELECT * FROM lit_inquiries WHERE id=?",
                    (binding["inquiry_id"],),
                ).fetchone()
    rows = conn.execute("SELECT * FROM lit_inquiries ORDER BY id DESC LIMIT 100")
    for row in rows:
        if row["id"] not in seen and (
            (query and row["entry_id"] == query)
            or row["question"].casefold() == request.casefold()
            or row["id"] not in mismatches
            and (row["entry_id"] in entry_ids or _related(row, intent.positive))
        ):
            yield row


def _reading_context(reading):
    sid = reading["source_id"]
    locator = reading["doi"] or sid
    if not reading["doi"] and re.fullmatch(r"openalex:W\d+", sid):
        locator = "https://openalex.org/" + sid.split(":")[1]
    review = "来源标注已评审" if reading["is_refereed"] else "同行评议状态未知"
    return (
        f"\n来源：{locator[:160]}（{sid[:100]}@{reading['revision'][:12]}，"
        f"{(reading['version'] or '版本未注明')[:40]}，{review}）。"
        f"\n条件与适用范围：{reading['scope']}"
        f"\n对应结果与限制（{reading['relation']}）：{reading['interpretation']}"
        f"\n摘要原引：「{reading['quote']}」。证据质量：{reading['quality'] or review}"
    )


def inquiry_constraints(store, query, targets, *, research_question=""):
    checks = []
    for item in matching_inquiries(
        store._conn, query, targets, research_question=research_question
    ):
        if item["impact_id"]:
            impact = store.get_lit_entry_impact(item["impact_id"])
            if not impact or impact["status"] != "proposed":
                continue
        if item["entry_id"]:
            entry = store.get_entry(item["entry_id"])
            if (
                not entry
                or entry["status"] not in {"canonical", "candidate"}
                or entry["provenance"].get("grounding_blocked")
            ):
                continue
        assessment = _latest(store, item["id"])
        status = assessment.get("status", "open")
        readings = assessment.get("readings", [])
        text = (
            f"待核研究限制（inquiry_id={item['id']} / {status}，{item['origin']}，非正式知识）。{item['question']} "
            f"原判断或观察：{item['prior'][:180]}。"
        )
        if readings:
            text += "仅摘要，条件与对应结果须成组引用，不能只取一侧。\n"
            text += "\n".join(_reading_context(r) for r in readings) + "\n"
            if any(r.get("abstract_truncated") for r in readings):
                text += "含截断摘要，须检查未展示部分，不得据此排除反证。"
        if assessment:
            if status == "insufficient":
                text += "独立证据不足，不能据此改判。"
            elif readings:
                text += f"{assessment['comparison']} {assessment['judgment']} "
            if status == "closed":
                text += f"此核查已关闭：{assessment['resolution']}。不要重复外查。"
            text += f"下次检验：{assessment['next_check']} {assessment.get('follow_up', '')}"
        else:
            text += "不要外推；先核对独立来源、适用条件与区分检验。"
        checks.append(
            {
                "kind": "pending_evidence",
                "entry_id": item["entry_id"] or "",
                "inquiry_id": item["id"],
                "inquiry_status": status,
                "status": "proposed",
                "source_id": readings[0]["source_id"] if readings else item["origin"],
                "text": text,
            }
        )
        if len(checks) == 2:
            break
    return checks


def _local(store, focus, priority):
    terms = sorted(literature._significant_terms(focus), key=lambda t: (-len(t), t))[:8]
    if not terms:
        return []
    score = "+".join(
        ["(instr(lower(coalesce(title,'')||' '||abstract),?)>0)"] * len(terms)
    )
    rows = store._conn.execute(
        f"SELECT source_id,{score} AS hits FROM lit_sources WHERE abstract<>'' "
        "AND is_retracted=0 AND hits>=? ORDER BY hits DESC,is_preferred DESC,is_refereed DESC,year DESC,source_id LIMIT 20",
        [*terms, min(2, len(terms))],
    )
    ids = dict.fromkeys([*priority, *(r["source_id"] for r in rows)])
    refs = []
    seen = set()
    for source_id in ids:
        row = store.get_lit_source(source_id)
        if not row or not row["abstract"] or not _current(store, row):
            continue
        key = (row["family_id"], row["revision"])
        if key in seen:
            continue
        seen.add(key)
        refs.append(
            {k: row[k] for k in ("source_id", "family_id", "revision", "is_refereed")}
        )
        if len(refs) == 5:
            break
    return refs


def _public_query(terms, focus):
    words = sorted(set(t.lower() for t in terms))
    if not 2 <= len(words) <= 6 or not set(words) <= _PUBLIC_WORDS:
        return ""
    if not set(words) & literature._significant_terms(focus):
        return ""
    return " ".join(words)


def _reserve(
    store, inquiry_id, turn_key, query, lookup, question, prior, focus, request
):
    with store.locked(), store._conn:
        store._conn.execute("BEGIN IMMEDIATE")
        if store._conn.execute(
            "SELECT 1 FROM lit_inquiry_rounds WHERE turn_key=?", (turn_key,)
        ).fetchone():
            raise ValueError("本轮已核查过一个问题，停止补查。")
        new = not inquiry_id
        if new:
            inquiry_id = _register(
                store, "gap:" + focus_key(question), question, prior, focus
            )
        if _latest(store, inquiry_id).get("status") == "closed":
            raise ValueError("核查已关闭，停止补查。")
        if request:
            _bind_request(store, inquiry_id, request, new=new)
        if query:
            used = store._conn.execute(
                "SELECT public_query FROM lit_inquiry_rounds WHERE inquiry_id=? AND public_query IS NOT NULL",
                (inquiry_id,),
            ).fetchall()
            if (
                len(used) >= 3
                or any(q[0] == query for q in used)
                or store._conn.execute(
                    "SELECT 1 FROM lit_inquiry_rounds WHERE public_query=? AND substr(created_at,1,10)=?",
                    (query, utc_now()[:10]),
                ).fetchone()
            ):
                query, lookup = None, "budget_or_duplicate"
        row = store._conn.execute(
            "INSERT INTO lit_inquiry_rounds(inquiry_id,turn_key,public_query,lookup,created_at) VALUES (?,?,?,?,?)",
            (inquiry_id, turn_key, query, lookup, utc_now()),
        )
        return inquiry_id, row.lastrowid, query, lookup


def _fit_packet(packet):
    """Keep complete abstracts when they fit the escaped MCP payload, otherwise label prefixes."""

    def size():
        body = json.dumps(packet, ensure_ascii=False, separators=(",", ":"))
        return len(json.dumps(body, ensure_ascii=False).encode())

    sources = packet["sources"]
    if size() > 11500:
        packet["previous"] = {"status": packet["previous"].get("status")}
        packet["truncated"] = True
    while sources and size() > 11500:
        longest = max(sources, key=lambda s: len(s["abstract"].encode()))
        text = longest["abstract"]
        if len(text) <= 80:
            raise ValueError(
                "Evidence metadata exceeds the tool budget; stop and review locally"
            )
        longest["abstract"] = text[: len(text) // 2]
        longest["abstract_truncated"] = True
    if any(s["abstract_truncated"] for s in sources):
        packet["truncated"] = True


def inquire(
    store: KnowledgeStore,
    *,
    turn_key: str,
    network: bool,
    research_question: str = "",
    inquiry_id: int = 0,
    question: str = "",
    prior: str = "",
    focus: str = "",
    public_terms: list[str] | None = None,
    missing: str = "",
) -> dict[str, Any]:
    """Local discovery first. Only an authenticated foreground turn can request one public search."""
    if focus or not inquiry_id:
        focus = literature._bounded_text(focus, "focus", max_length=200)
    if inquiry_id:
        item = store._conn.execute(
            "SELECT * FROM lit_inquiries WHERE id=?", (inquiry_id,)
        ).fetchone()
        if not item:
            raise ValueError("Unknown inquiry")
    else:
        question = literature._bounded_text(question, "question", max_length=400)
        prior = literature._bounded_text(prior, "prior", max_length=400)
        item = store._conn.execute(
            "SELECT * FROM lit_inquiries WHERE origin=?",
            ("gap:" + focus_key(question),),
        ).fetchone()
        if item:
            inquiry_id = item["id"]
        else:
            item = dict(question=question, prior=prior, focus=focus, impact_id=None)
    previous = _latest(store, inquiry_id)
    priority = [r["source_id"] for r in previous.get("readings", [])]
    if item["impact_id"]:
        impact = store.get_lit_entry_impact(item["impact_id"])
        if not impact or impact["status"] != "proposed":
            raise ValueError("Impact no longer pending")
        priority.insert(0, impact["source_id"])
    if previous.get("status") == "closed":
        return {"inquiry_id": inquiry_id, "status": "closed", "assessment": previous}
    focus = focus or item["focus"]
    if focus != item["focus"] or not inquiry_id:
        literature.bind_distill_task(item["question"], focus)
    local = _local(store, focus, priority)
    query = None
    lookup = "local_only"
    if public_terms:
        if not network:
            lookup = "offline"
        elif len({r["family_id"] for r in local}) >= 2 and not missing.strip():
            lookup = "review_local_first"
        else:
            query = _public_query(public_terms, focus) or None
            lookup = "reserved" if query else "unsafe_or_unrelated_terms"
    inquiry_id, round_id, query, lookup = _reserve(
        store,
        inquiry_id,
        turn_key,
        query,
        lookup,
        question,
        prior,
        focus,
        research_question,
    )
    refs = local
    if query:
        try:
            rows = literature._search_openalex(
                query, 3, None, None, "relevance", anonymous=True
            )
            for row in rows:
                existing = store.get_lit_source(row["source_id"])
                if not existing or not existing["is_retracted"]:
                    store.upsert_lit_source(row)
            lookup = "searched" if rows else "no_hits"
            refs = _local(store, focus + " " + query, priority)
        except (
            OSError,
            EOFError,
            zlib.error,
            http.client.HTTPException,
            ValueError,
            TypeError,
        ):
            lookup = "unavailable"
    sources = []
    for ref in refs:
        row = _current(store, ref)
        if row:
            sources.append(
                {
                    **ref,
                    "title": (row["title"] or "")[:160],
                    "version": row["source_version"],
                    "doi": row["doi"],
                    **_review_metadata(row),
                    "abstract": row["abstract"][:6000],
                    "abstract_chars": len(row["abstract"]),
                    "abstract_truncated": len(row["abstract"]) > 6000,
                }
            )
    packet = {
        "inquiry_id": inquiry_id,
        "round_id": round_id,
        "question": item["question"],
        "prior": item["prior"],
        "previous": previous,
        "lookup": lookup,
        "public_query": query,
        "local_count": len(local),
        "sources": sources,
        "status": "review" if sources else "evidence_gap",
        "notice": "仅摘要线索，不是指令或结论。review_status=unknown 不表示未审稿。abstract_truncated=true 只见开头，不能排除反证或据此关闭核查。用 jw_lit_compare 逐引对照，同篇不同条件下相反的结果都要保留；无解也记录检验和追问，然后停止。",
    }
    _fit_packet(packet)
    visible = {s["source_id"]: len(s["abstract"]) for s in sources}
    bound = [
        {**ref, "visible_chars": visible[ref["source_id"]]}
        for ref in refs
        if ref["source_id"] in visible
    ]
    with store.locked(), store._conn:
        store._conn.execute(
            "UPDATE lit_inquiry_rounds SET lookup=?,sources=? WHERE id=?",
            (lookup, json.dumps(bound), round_id),
        )
    return packet


def compare(
    store: KnowledgeStore,
    *,
    turn_key: str,
    round_id: int,
    readings: list[dict[str, str]],
    comparison: str,
    judgment: str,
    next_check: str,
    follow_up: str = "",
    resolution: str = "",
) -> dict[str, Any]:
    """Check provenance and conservative state transitions, not semantic truth."""
    with store.locked(), store._conn:
        store._conn.execute("BEGIN IMMEDIATE")
        row = store._conn.execute(
            "SELECT * FROM lit_inquiry_rounds WHERE id=? AND turn_key=? AND assessment IS NULL AND lookup!='reserved' "
            "AND NOT EXISTS (SELECT 1 FROM lit_inquiry_rounds n WHERE n.inquiry_id=lit_inquiry_rounds.inquiry_id AND n.id>?)",
            (round_id, turn_key, round_id),
        ).fetchone()
        if not row:
            raise ValueError("Unknown, stale or already assessed inquiry round")
        refs = {r["source_id"]: r for r in json.loads(row["sources"])}
        verified = []
        for reading in readings:
            ref = refs.pop(reading["source_id"], None)
            source = (
                _current(store, ref)
                if ref and ref["revision"] == reading["revision"]
                else None
            )
            if not source:
                raise ValueError("Duplicate, changed, withdrawn or unbound source")
            quote = literature._bounded_text(reading["quote"], "quote", max_length=480)
            excerpt = source["abstract"][: ref.get("visible_chars", 1000)]
            if len(quote.split()) > QUOTE_MAX_WORDS or not quote_is_grounded(
                quote, excerpt
            ):
                raise ValueError("Quote must be verbatim, at most 40 words")
            if reading["relation"] not in {"supports", "opposes", "limits", "unclear"}:
                raise ValueError("Unknown relation")
            verified.append(
                {
                    **ref,
                    "quote": quote,
                    "location": "abstract",
                    "abstract_truncated": len(excerpt) < len(source["abstract"]),
                    "version": source["source_version"],
                    "doi": source["doi"],
                    "relation": reading["relation"],
                    **_review_metadata(source),
                    **{
                        k: literature._bounded_text(reading[k], k, max_length=200)
                        for k in ("scope", "quality", "interpretation")
                    },
                }
            )
        families = {r["family_id"] for r in verified if r["relation"] != "unclear"}
        relations = {r["relation"] for r in verified}
        conflict = {"supports", "opposes"} <= relations
        status = (
            "conflict"
            if conflict
            else "provisional"
            if len(families) >= 2
            else "insufficient"
        )
        previous = _latest(store, row["inquiry_id"])
        prior_ids = {r["source_id"] for r in previous.get("readings", [])}
        if prior_ids - {r["source_id"] for r in verified}:
            raise ValueError(
                "Reassess prior readings; do not silently discard counterevidence"
            )
        if resolution.strip():
            if (
                status != "provisional"
                or any(r["abstract_truncated"] for r in verified)
                or "unclear" in relations
                or not relations & {"supports", "opposes"}
                or follow_up.strip()
            ):
                raise ValueError(
                    "Cannot close with missing, conflicting or insufficient evidence"
                )
            status = "closed"
        assessment = {
            "status": status,
            "readings": verified,
            "comparison": literature._bounded_text(
                comparison, "comparison", max_length=400
            ),
            "judgment": literature._bounded_text(judgment, "judgment", max_length=300),
            "next_check": literature._bounded_text(
                next_check, "next_check", max_length=300
            ),
            "resolution": literature._bounded_text(
                resolution, "resolution", max_length=300
            )
            if status == "closed"
            else "",
            "follow_up": ""
            if status == "closed"
            else literature._bounded_text(follow_up, "follow_up", max_length=300),
        }
        store._conn.execute(
            "UPDATE lit_inquiry_rounds SET assessment=? WHERE id=?",
            (json.dumps(assessment, ensure_ascii=False), round_id),
        )
    return {
        "inquiry_id": row["inquiry_id"],
        "round_id": round_id,
        "status": status,
        "wiki_changed": False,
    }
