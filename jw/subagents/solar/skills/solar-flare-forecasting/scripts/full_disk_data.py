"""Build full-disk research rows from NCEI Flare Report and XRS minute files."""

from datetime import UTC, datetime
from pathlib import Path
import warnings

import numpy as np
import pandas as pd

from validate_forecast_split import validate_rows

DAY = 1440
STEP = 360
TARGETS = ("c", "m")
EPOCHS = {
    "seconds since 1970-01-01 00:00:00 UTC": 0,
    "seconds since 2000-01-01 12:00:00 UTC": 946728000,
}


def minute(date: str) -> int:
    return (
        int(datetime.strptime(date, "%Y-%m-%d").replace(tzinfo=UTC).timestamp()) // 60
    )


def utc(t: int) -> str:
    return datetime.fromtimestamp(int(t) * 60, UTC).isoformat()


def schedule(boundaries: list[int], lag: int) -> pd.DataFrame:
    splits = ["train", "calibration", "threshold", "test"]
    if len(boundaries) != 5 or lag < 1 or lag >= DAY:
        raise ValueError("need five boundaries and a delay of 1–1439 minutes")
    rows = []
    for name, start, stop in zip(splits, boundaries[:-1], boundaries[1:], strict=True):
        embargo = 0 if name == "test" else DAY
        if stop - start < DAY + embargo:
            raise ValueError(f"empty {name} period")
        for t in range(start, stop - DAY - embargo + 1, STEP):
            rows.append(
                {"issue_time": utc(t), "split": name, "cutoff": utc(t - lag), "t": t}
            )
    result = validate_rows(rows, group_column=None, availability_column="cutoff")
    if result["issues"]:
        raise ValueError(result["issues"])
    return pd.DataFrame(rows)


def annual_files(root: Path, first: int, stop: int) -> tuple[list[Path], list[Path]]:
    catalog, flux = [], []
    for year in range(int(utc(first - 90 * DAY)[:4]), int(utc(stop - 1)[:4]) + 1):
        for directory, pattern, files in [
            ("catalog", f"sci_xrsf-l2-flrpt_geo_y{year}_v*.csv", catalog),
            ("xrs", f"sci_xrsf-l2-avg1m_g*_y{year}_v*.nc", flux),
        ]:
            matches = list((root / directory).glob(pattern))
            if len(matches) != 1 or not matches[0].is_file():
                raise ValueError(
                    f"expected one frozen file matching {directory}/{pattern}"
                )
            files.append(matches[0])
    return catalog, flux


def read_catalog(files: list[Path]) -> pd.DataFrame:
    data = []
    for path in files:
        events = pd.read_csv(
            path, usecols=["start_time", "time", "flare_id", "flare_class"]
        )
        if events.empty or events.isna().any().any():
            raise ValueError(f"missing event identity, timing or class in {path.name}")
        for col in ("start_time", "time"):
            times = pd.to_datetime(events[col], utc=True)
            if (
                col == "start_time"
                and not (times.dt.year == int(path.name.split("_y")[1][:4])).all()
            ):
                raise ValueError(f"wrong onset year in {path.name}")
            if not times.eq(times.dt.floor("min")).all():
                raise ValueError(f"unexpected sub-minute event in {path.name}")
            events[col] = times.to_numpy(dtype="datetime64[m]").astype(np.int64)
        data.append(events)
    events = pd.concat(data, ignore_index=True)
    if events.flare_id.duplicated().any() or (events.time <= events.start_time).any():
        raise ValueError(
            "duplicate flare ID or non-increasing start/peak; check timestamp precision"
        )
    parts = events.flare_class.str.extract(r"^([ABCMX])([0-9]+(?:\.[0-9]+)?)$")
    if parts.isna().any().any() or (parts[1].astype(float) <= 0).any():
        raise ValueError("invalid GOES class")
    events["strength"] = parts[1].astype(float) * parts[0].map(
        {"A": 0.01, "B": 0.1, "C": 1.0, "M": 10.0, "X": 100.0}
    )
    return events.sort_values("start_time").reset_index(drop=True)


def event_features(events: pd.DataFrame, times: np.ndarray, lag: int):
    if (
        not events.start_time.is_monotonic_increasing
        or (events.time <= events.start_time).any()
    ):
        raise ValueError("invalid event chronology")
    features = {}
    labels = {}
    for level, minimum in zip(TARGETS, (1, 10), strict=True):
        selected = events[events.strength >= minimum]
        start = selected.start_time.to_numpy()
        peak = selected.time.to_numpy()
        strength = selected.strength.to_numpy()
        left = np.searchsorted(start, times)
        right = np.searchsorted(start, times + DAY)
        labels[level] = (right > left).astype(int)
        counts = np.zeros((len(times), 4), dtype=int)
        recent = np.full(len(times), np.nan)
        max_strength = np.full(len(times), np.nan)
        for i, (t, lo, hi) in enumerate(
            zip(times, np.searchsorted(start, times - 90 * DAY), left, strict=True)
        ):
            known = peak[lo:hi] < t - lag
            ages = t - start[lo:hi][known]
            if ages.size:
                recent[i] = ages[-1]
                counts[i] = np.searchsorted(
                    ages[::-1], [DAY, 3 * DAY, 7 * DAY, 90 * DAY], side="right"
                )
                if counts[i, 0]:
                    max_strength[i] = strength[lo:hi][known][-counts[i, 0] :].max()
        features[f"age_{level}"] = recent
        features[f"max_{level}"] = max_strength
        for j, days in enumerate([1, 3, 7, 90]):
            features[f"count_{level}_{days}d"] = counts[:, j]
    return pd.DataFrame(features), pd.DataFrame(labels)


def read_flux(files: list[Path], first: int, stop: int) -> np.ndarray:
    from netCDF4 import Dataset

    flux = np.full(stop - first, np.nan, dtype=np.float32)
    seen = np.zeros(len(flux), dtype=bool)
    for path in files:
        with Dataset(path) as f:
            clock = f["time"]
            if clock.units not in EPOCHS or f["xrsb_flux"].units != "W/m2":
                raise ValueError(f"unknown time or flux units in {path.name}")
            seconds = clock[:].filled(np.nan) + EPOCHS[clock.units]
            if (
                not np.isfinite(seconds).all()
                or (seconds % 60).any()
                or (np.diff(seconds) <= 0).any()
            ):
                raise ValueError(f"invalid minute clock in {path.name}")
            year = int(path.name.split("_y")[1][:4])
            if (
                not len(seconds)
                or seconds[0] < minute(f"{year}-01-01") * 60
                or seconds[-1] >= minute(f"{year + 1}-01-01") * 60
            ):
                raise ValueError(f"wrong XRS year in {path.name}")
            ix = seconds.astype(np.int64) // 60 - first
            flag = f["xrsb_flag" if "xrsb_flag" in f.variables else "xrsb_flags"]
            if flag.flag_meanings.split()[0] != "good_data":
                raise ValueError(f"unknown XRS quality policy in {path.name}")
            values = f["xrsb_flux"][:].filled(np.nan)
            inside = (ix >= 0) & (ix < len(flux))
            if seen[ix[inside]].any():
                raise ValueError(f"overlapping satellite records in {path.name}")
            seen[ix[inside]] = True
            good = (
                inside & (flag[:].filled(255) == 0) & np.isfinite(values) & (values > 0)
            )
            flux[ix[good]] = np.log10(values[good])
    return flux


def flux_features(flux: np.ndarray, offsets: np.ndarray, lag: int):
    if lag < 1 or offsets.min() < DAY + lag or offsets.max() + DAY > len(flux):
        raise ValueError("insufficient time grid for the registered windows")
    windows = np.lib.stride_tricks.sliding_window_view(flux, DAY)
    summary, sequence, coverage = [], [], []
    for i in range(0, len(offsets), 512):
        ix = offsets[i : i + 512]
        past = windows[ix - lag - DAY]
        coverage.append(np.isfinite(windows[ix]).mean(axis=1))
        valid = np.isfinite(past).mean(axis=1)
        past[valid < 0.5] = np.nan
        hours = past.reshape(-1, 24, 60)
        hours[np.isfinite(hours).sum(axis=2) < 30] = np.nan
        with warnings.catch_warnings():
            warnings.filterwarnings(
                "ignore", message="All-NaN slice encountered|Mean of empty slice"
            )
            hourly = np.nanmean(hours, axis=2)
            background = np.nanmin(past, axis=1)
            summary.append(
                np.column_stack(
                    [
                        hourly[:, -1],
                        np.nanmean(past[:, -STEP:], axis=1),
                        np.nanmean(past, axis=1),
                        np.nanmax(past[:, -STEP:], axis=1),
                        np.nanmax(past, axis=1),
                        background,
                        hourly[:, -1] - np.nanmean(hourly[:, -6:-1], axis=1),
                        valid,
                    ]
                )
            )
            sequence.append(past - background[:, None])
    return np.vstack(summary), np.vstack(sequence), np.concatenate(coverage)
