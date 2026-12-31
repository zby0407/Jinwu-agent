"""Adapter for the existing operational catalogue. Never treat gaps as quiet."""

from datetime import datetime, timezone

from jw.codex_runtime.research_checks import instant
from jw.codex_runtime.research_predictions import Forecast, Observation, issue


def register_forecast(root, workspace, scope, origin, result, online):
    watches = []
    for target in ("C1.0+", "M1.0+"):
        ident = result["attempt_id"] + "-" + target
        forecast = Forecast(
            issue_id=ident,
            series="GOES 24h · " + target,
            issued=result["issued_utc"],
            start=result["prediction_window"]["start"],
            end=result["prediction_window"]["end"],
            probability=result["probabilities"][target],
            observations=f"work/observations/{ident}.json",
        )
        watches.append(
            issue(
                root,
                workspace,
                scope,
                origin,
                forecast,
                adapter="goes" if online else None,
            )
        )
    return watches


def coverage(root, key, spec, now):
    """Cache availability only. The one-day feed may roll past the issue before a catalogue settles."""
    import json, math
    from jw import solar_live
    from jw.codex_runtime.research_jobs import _db

    start, end = map(instant, (spec["start"], spec["end"]))
    first, last = math.ceil(start / 60), math.ceil(end / 60)
    if end - start != 86400 or now < start:
        return False
    with _db(root) as db:
        db.execute(
            "CREATE TABLE IF NOT EXISTS goes_coverage(key TEXT PRIMARY KEY, minutes TEXT, checked REAL)"
        )
        row = db.execute("SELECT * FROM goes_coverage WHERE key=?", (key,)).fetchone()
    minutes = set(json.loads(row["minutes"])) if row else set()
    if len(minutes) == last - first:
        return True
    if now - end > 86400 or (row and now < end and now - row["checked"] < 21600):
        return False
    for sample in solar_live.xray_rows():
        if (
            sample.get("energy") != "0.1-0.8nm"
            or not solar_live._positive(sample.get("flux"))
            or not sample.get("time_tag")
        ):
            continue
        stamp = solar_live._utc(sample["time_tag"]).timestamp()
        minute = int(stamp // 60)
        if first <= minute < last and stamp <= now:
            minutes.add(minute)
    with _db(root) as db:
        db.execute(
            "INSERT OR REPLACE INTO goes_coverage VALUES (?,?,?)",
            (key, json.dumps(sorted(minutes)), now),
        )
    return len(minutes) == last - first


def observe(spec, now, root, key):
    from jw import solar_live

    start, end = (instant(spec[k]) for k in ("start", "end"))
    if now - end > 5 * 86400:
        return None
    rows = solar_live.flare_rows()
    events = solar_live.recent_flares(rows, len(rows))
    if not events or len(events) != len(rows):
        return None
    # Require catalogue entries bracketing the evaluation window. A positive
    # listing is usable. A non-listing alone cannot certify continuous coverage.
    if instant(events[-1]["begin_at"]) > start or instant(events[0]["begin_at"]) < end:
        return None
    threshold = "M" if spec["series"].endswith("M1.0+") else "C"
    active = [e for e in events if start <= instant(e["begin_at"]) < end]
    if any(not e["end_at"] or instant(e["end_at"]) > now for e in active):
        return None
    outcome = any(
        "ABCMX".index(e["class"][0]) >= "ABCMX".index(threshold) for e in active
    )
    if not outcome and not coverage(root, key, spec, now):
        return None
    available = now
    return Observation(
        issue_id=spec["issue_id"],
        source=solar_live.FLARES_URL
        + (" + " + solar_live.XRAYS_URL if not outcome else ""),
        observed_at=datetime.fromtimestamp(available, timezone.utc).isoformat(),
        start=spec["start"],
        end=spec["end"],
        complete=True,
        outcome=outcome,
        revision=1,
    )
