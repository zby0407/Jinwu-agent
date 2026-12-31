"""One bounded, causal signal assembled from a planner's public recipe."""

import re

import numpy as np

ATOM = r"(floor|spread|tail|c_only|m_count|strength|c_age|m_age|short_floor|hardness|hard_tail|xrs_a|xrs_b|xrs_ratio)\((\d{1,3}),(\d{1,3})\)"
HOURS = (6, 12, 24, 48, 72, 120, 168)
SHORT = {"short_floor", "hardness", "hard_tail", "xrs_a", "xrs_ratio"}
SERIES = {"xrs_a", "xrs_b", "xrs_ratio"}
XRS = SHORT | SERIES | {"floor", "spread", "tail"}
AFTERGLOW_HOURS = 6
MODELS = {"linear", "interaction", "spline", "tree", "trajectory", "dual", "tri"}


def recipe(text, model="linear"):
    bits = re.split(r"([-*])", text.replace(" ", ""))
    if len(bits) not in (1, 3):
        raise ValueError("需要一个量或两个量的差/乘积")
    terms = []
    for value in bits[::2]:
        m = re.fullmatch(ATOM, value)
        if not m:
            raise ValueError("信号格式应为 名称(窗长小时,滞后小时)")
        kind, hours, lag = m[1], int(m[2]), int(m[3])
        if hours not in HOURS or lag not in (0, *HOURS) or hours + lag > 336:
            raise ValueError("信号窗口超出范围")
        if (kind in SERIES) != (model == "trajectory") or (
            kind in SERIES and len(bits) != 1
        ):
            raise ValueError(
                "trajectory 与单个时序源 xrs_a、xrs_b 或 xrs_ratio 必须配套使用"
            )
        terms.append((kind, hours, lag))
    if len(terms) == 2 and terms[0] == terms[1]:
        raise ValueError("组合需要不同的量")
    return (bits[1] if len(bits) == 3 else ""), terms


def excluded_peak_ages(terms):
    """Lookback spans where a known C+ peak contaminates the clean comparison."""
    spans = [(0, AFTERGLOW_HOURS)]
    for lag, hours in sorted((lag, hours) for k, hours, lag in terms if k in XRS):
        start, stop = spans[-1]
        end = lag + hours + AFTERGLOW_HOURS
        if lag <= stop:
            spans[-1] = (start, max(stop, end))
        else:
            spans.append((lag, end))
    return spans


def _flux(kind, values, right, width):
    result = np.full(len(right), np.nan)
    for i, stop in enumerate(right):
        if stop < width or stop > len(values):
            continue
        window = values[stop - width : stop]
        valid = window[np.isfinite(window)]
        if len(valid) < 0.9 * width:
            continue
        p10, p50, p90, p99 = np.quantile(valid, [0.1, 0.5, 0.9, 0.99])
        result[i] = {
            "floor": p10,
            "spread": p90 - p10,
            "tail": p99 - p90,
            "short_floor": p10,
            "hardness": p50,
            "hard_tail": p90 - p50,
        }[kind]
    return result


def _events(kind, events, right, width):
    peak = np.asarray(events["time"])
    strength = np.asarray(events["strength"])
    mask = strength >= (10 if kind in ("m_count", "m_age") else 1)
    if kind == "c_only":
        mask &= strength < 10
    order = np.argsort(peak[mask])
    peak = peak[mask][order]
    left = np.searchsorted(peak, right - width)
    end = np.searchsorted(peak, right)
    if kind.endswith("_age"):
        age = np.full(len(right), float(width))
        known = end > left
        age[known] = right[known] - peak[end[known] - 1]
        return np.log1p(age / 60)
    if kind == "strength":
        total = np.r_[0, np.cumsum(strength[mask][order])]
        return np.log1p((total[end] - total[left]) * 1440 / width)
    return np.log1p((end - left) * 1440 / width)


def dual_history(rows, level, history, events, cutoff):
    # event_features gives age since onset only for peaks known before cutoff.
    age = history[f"age_{level}"].fillna(72 * 60).clip(upper=72 * 60) / 60
    counts = history[f"count_{level}_3d"]
    strength = _events("strength", events, cutoff, 48 * 60)
    for r, hours, count, rate in zip(rows, age, counts, strength, strict=True):
        r["age_hours_capped"] = float(hours)
        r["count_72h"] = int(count)
        r["strength_48h"] = float(rate)
        r["repeat_weight"] = min(1.0, (72 - hours) / 48)


def buildup_history(rows, events, cutoff):
    strength = np.asarray(events["strength"])
    peaks = np.sort(np.asarray(events["time"])[(strength >= 1) & (strength < 10)])
    left, mid, end = (np.searchsorted(peaks, cutoff - d * 1440) for d in (3, 1, 0))
    age = np.full(len(rows), 72 * 60)
    known = end > left
    age[known] = cutoff[known] - peaks[end[known] - 1]
    for r, recent, prior, wait in zip(rows, end - mid, mid - left, age, strict=True):
        # Split only the pure quiet arm. Keep dual's transition and repeat arm intact.
        state = "repeat"
        if r["repeat_weight"] == 0:
            state = "buildup" if 2 * recent > prior else "quiet"
        r.update(
            state=state,
            c_only_24h=int(recent),
            c_only_prior_48h=int(prior),
            c_only_wait_hours=float(wait / 60),
        )


def read_short(files, start, stop):
    from netCDF4 import Dataset
    from full_disk_data import EPOCHS

    out = np.full(stop - start, np.nan, dtype=np.float32)
    for path in files:
        with Dataset(path) as ds:
            clock = ds["time"]
            a = ds["xrsa_flux"]
            quality = ds["xrsa_flag" if "xrsa_flag" in ds.variables else "xrsa_flags"]
            if (
                a.units != "W/m2"
                or quality.flag_meanings.split()[0] != "good_data"
                or a.dimensions != clock.dimensions
                or quality.dimensions != clock.dimensions
            ):
                raise ValueError("XRS-A 单位、时间轴或质量标志不匹配")
            seconds = clock[:].filled(np.nan) + EPOCHS[clock.units]
            if (
                not np.isfinite(seconds).all()
                or (seconds % 60).any()
                or (np.diff(seconds) <= 0).any()
            ):
                raise ValueError("XRS-A 时钟无效")
            minute = seconds.astype(np.int64) // 60 - start
            flux = a[:].filled(np.nan)
            good = (
                (minute >= 0)
                & (minute < len(out))
                & (quality[:].filled(255) == 0)
                & np.isfinite(flux)
                & (flux > 0)
            )
            if np.isfinite(out[minute[good]]).any():
                raise ValueError("XRS-A 时间重叠")
            out[minute[good]] = np.log10(flux[good])
    return out


def _trajectory(values, right, width):
    """Four equally spaced log-flux means, oldest first, on common coverage."""
    result = np.full((len(right), 4), np.nan)
    for i, stop in enumerate(right):
        if width <= stop <= len(values):
            bins = values[stop - width : stop].reshape(4, -1)
            if (np.isfinite(bins).mean(axis=1) >= 0.9).all():
                result[i] = np.nanmean(bins, axis=1, dtype=np.float64)
    return result


def signal(text, events, flux, offsets, times, delay, *, short=None, model="linear"):
    op, terms = recipe(text, model)
    values = []
    for kind, hours, lag in terms:
        shift = delay + lag * 60
        source = flux
        if kind in SHORT:
            if short is None or short.shape != flux.shape:
                raise ValueError("需要时间对齐的 XRS-A 观测")
            source = short if kind in ("short_floor", "xrs_a") else short - flux
        if kind in SERIES:
            return _trajectory(source, offsets - shift, hours * 60)
        if kind in XRS:
            values.append(_flux(kind, source, offsets - shift, hours * 60))
        else:
            values.append(_events(kind, events, times - shift, hours * 60))
    if op == "-":
        return values[0] - values[1]
    if op == "*":
        return values[0] * values[1]
    return values[0]


def augment(base, values, train):
    values = values.reshape(len(base), -1)
    valid = np.isfinite(values).all(axis=1)
    source = values[train & valid]
    if len(source) < 30:
        raise ValueError(
            f"训练折仅有 {len(source)} 个有效信号窗口，少于 30，需补齐观测"
        )
    if np.std(source, axis=0).max() < 1e-10:
        raise ValueError("训练折各窗口的信号无变化，当前设计无法区分风险")
    # A shared scale keeps the sorted control independent of bin positions.
    standardized = np.where(
        valid[:, None], (values - source.mean()) / source.std(), 0.0
    )
    return np.column_stack((base, standardized))
