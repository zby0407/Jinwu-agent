"""Parse registered observational dataset files into bounded table previews.

The WebUI's data-source settings dialog uses these helpers to show what an
ingested dataset actually looks like: column structure, head/tail sample
rows, numeric statistics, and a downsampled series suitable for a sparkline.

The summary caps parsed rows and downsamples its series. Paginated previews
scan the entire dataset for the row count and column layout, then return no
more than ``_PAGE_SIZE`` rows in source order.
"""

from __future__ import annotations

import csv
import json
import math
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from io import StringIO
from itertools import chain, islice
from pathlib import Path
from typing import Any

from .solar_data_catalog import _wso_current_rows

_HEAD_ROWS = 8
_TAIL_ROWS = 8
_MAX_PARSE_LINES = 200_000
_MAX_SERIES_POINTS = 240
_PAGE_SIZE = 200

_MISSING_TOKENS = {"", "NaN", "nan", "NA", "N/A", "-1", "-1.0", "XXX"}

# Human-readable column labels per dataset id. Generic fallbacks are
# generated when a dataset is not listed here.
_COLUMN_LABELS: dict[str, list[str]] = {
    "silso-monthly-total-v2": [
        "year",
        "month",
        "date",
        "sunspot_number",
        "stddev",
        "observations",
        "marker",
    ],
    "silso-monthly-smoothed-v2": [
        "year",
        "month",
        "date",
        "smoothed_sunspot_number",
        "stddev",
        "observations",
        "marker",
    ],
    "silso-cycle-extrema-v2": [
        "cycle",
        "min_year",
        "min_month",
        "min_sn",
        "max_year",
        "max_month",
        "max_sn",
        "duration_years",
        "duration_months",
    ],
    "mwo-wso-polar-field-v2": [
        "n_mwo_year",
        "n_mwo_field_gauss",
        "n_mwo_sem",
        "n_wso_year",
        "n_wso_field_gauss",
        "n_wso_sem",
        "s_mwo_year",
        "s_mwo_field_gauss",
        "s_mwo_sem",
        "s_wso_year",
        "s_wso_field_gauss",
        "s_wso_sem",
    ],
    "noaa-swpc-monthly-f107-v1": ["month", "f10_7_flux"],
    "wso-current-polar-field-v1": [
        "date",
        "north_microtesla",
        "south_microtesla",
        "average_microtesla",
        "north_filtered_microtesla",
        "south_filtered_microtesla",
        "average_filtered_microtesla",
    ],
}

# Preferred (label column, value column, series name) tuples per dataset.
# The first resolvable tuple wins; up to two value columns are emitted.
_SERIES_SPECS: dict[str, list[tuple[str, str, str]]] = {
    "silso-monthly-total-v2": [("month_label", "sunspot_number", "月度总黑子数")],
    "silso-monthly-smoothed-v2": [
        ("month_label", "smoothed_sunspot_number", "13 个月平滑黑子数")
    ],
    "silso-cycle-extrema-v2": [("cycle", "max_sn", "活动周峰值黑子数")],
    "mwo-wso-polar-field-v2": [
        ("n_mwo_year", "n_mwo_field_gauss", "北半球极区磁场"),
        ("s_mwo_year", "s_mwo_field_gauss", "南半球极区磁场"),
    ],
    "noaa-swpc-monthly-f107-v1": [("month", "f10_7_flux", "F10.7 射电流量")],
    "wso-current-polar-field-v1": [
        ("date", "north_microtesla", "北半球"),
        ("date", "south_microtesla", "南半球"),
    ],
}


def _coerce(raw: str) -> float | str | None:
    token = raw.strip()
    if token in _MISSING_TOKENS:
        return None
    try:
        value = float(token)
    except ValueError:
        return token
    if not math.isfinite(value):
        return None
    return value


def _round(value: float) -> float:
    return round(value, 4)


def _is_numeric_cell(cell: float | str | None) -> bool:
    return isinstance(cell, (int, float)) and not isinstance(cell, bool)


def _sniff_delimiter(sample_lines: list[str]) -> str | None:
    joined = "\n".join(sample_lines[:20])
    if ";" in joined:
        return ";"
    if "," in joined:
        return ","
    if "\t" in joined:
        return "\t"
    return None


def _parse_text_rows(lines: Iterable[str]) -> Iterator[list[str]]:
    """Split raw text into field rows, skipping blanks and ``#`` comments."""

    content = (
        line for line in lines if line.strip() and not line.strip().startswith("#")
    )
    sample = list(islice(content, 20))
    delimiter = _sniff_delimiter(sample)
    remaining = chain(sample, content)
    if delimiter:
        yield from (row for row in csv.reader(remaining, delimiter=delimiter) if row)
    else:
        yield from (line.split() for line in remaining)


def _looks_like_header(row: list[str]) -> bool:
    if not row:
        return False

    def _is_number(cell: str) -> bool:
        try:
            float(cell.strip())
        except ValueError:
            return False
        return True

    numeric = sum(1 for cell in row if _is_number(cell))
    return numeric < max(1, len(row) // 2)


def _column_labels(dataset_id: str, header: list[str] | None, width: int) -> list[str]:
    labels = list(_COLUMN_LABELS.get(dataset_id) or [])
    if header:
        labels = [cell.strip() or f"col_{i + 1}" for i, cell in enumerate(header)]
    while len(labels) < width:
        labels.append(f"col_{len(labels) + 1}")
    return labels[:width]


def _build_table(
    dataset_id: str,
    header: list[str] | None,
    body: list[list[Any]],
) -> dict[str, Any]:
    width = max(len(header or []), max((len(row) for row in body), default=0))
    labels = _column_labels(dataset_id, header, width)
    columns: list[dict[str, Any]] = []
    stats: list[dict[str, Any]] = []
    for index, name in enumerate(labels):
        cells = [row[index] if index < len(row) else None for row in body]
        numeric_cells = [cell for cell in cells if _is_numeric_cell(cell)]
        missing = sum(1 for cell in cells if cell is None)
        columns.append(
            {
                "name": name,
                "numeric": len(numeric_cells) > max(1, len(cells) // 2),
                "missing": missing,
            }
        )
        if numeric_cells:
            values = [float(cell) for cell in numeric_cells]
            stats.append(
                {
                    "name": name,
                    "min": _round(min(values)),
                    "max": _round(max(values)),
                    "mean": _round(sum(values) / len(values)),
                    "missing": missing,
                }
            )
    return {"columns": columns, "stats": stats, "labels": labels}


def _downsample(
    points: list[dict[str, Any]], limit: int = _MAX_SERIES_POINTS
) -> list[dict[str, Any]]:
    if len(points) <= limit:
        return points
    stride = math.ceil(len(points) / limit)
    sampled = points[::stride]
    if sampled[-1] != points[-1]:
        sampled.append(points[-1])
    return sampled


def _format_number(value: float | int) -> str:
    numeric = float(value)
    if numeric.is_integer() and abs(numeric) < 1e15:
        return str(int(numeric))
    return str(round(numeric, 2))


def _compose_label(labels: list[str], row: list[Any], label_col: str) -> str | None:
    """Format a human axis label from the row's key column."""

    values = dict(zip(labels, row, strict=False))
    year = values.get("year")
    month = values.get("month")
    if (
        isinstance(year, (int, float))
        and isinstance(month, (int, float))
        and not isinstance(year, bool)
        and not isinstance(month, bool)
    ):
        return f"{int(year):04d}-{int(month):02d}"
    value = values.get(label_col)
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return _format_number(value)
    if isinstance(value, str) and value:
        return value
    return None


def _build_series(
    dataset_id: str, labels: list[str], body: list[list[Any]]
) -> list[dict[str, Any]]:
    specs = _SERIES_SPECS.get(dataset_id, [])
    series: list[dict[str, Any]] = []
    for label_col, value_name, display_name in specs:
        if len(series) >= 2:
            break
        if value_name not in labels:
            continue
        value_index = labels.index(value_name)
        points: list[dict[str, Any]] = []
        for row in body:
            value = row[value_index] if value_index < len(row) else None
            if not _is_numeric_cell(value):
                continue
            label = _compose_label(labels, row, label_col) or str(len(points) + 1)
            points.append({"label": label, "value": _round(float(value))})
        if points:
            series.append(
                {
                    "name": display_name,
                    "column": value_name,
                    "points": _downsample(points),
                    "point_count": len(points),
                }
            )
    return series


def _table_preview(
    dataset_id: str,
    header: list[str] | None,
    body: list[list[Any]],
    *,
    file_name: str,
) -> dict[str, Any]:
    table = _build_table(dataset_id, header, body)
    return {
        "dataset_id": dataset_id,
        "file": file_name,
        "columns": table["columns"],
        "stats": table["stats"],
        "row_count": len(body),
        "head_rows": body[:_HEAD_ROWS],
        "tail_rows": body[max(_HEAD_ROWS, len(body) - _TAIL_ROWS) :],
        "omitted_rows": max(0, len(body) - _HEAD_ROWS - _TAIL_ROWS),
        "series": _build_series(dataset_id, table["labels"], body),
    }


@contextmanager
def _dataset_rows(
    dataset_id: str, path: Path
) -> Iterator[tuple[list[str] | None, Iterable[list[Any]]]]:
    if path.suffix.lower() == ".json":
        payload = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(payload, list) or not all(
            isinstance(item, dict) for item in payload
        ):
            raise ValueError("JSON dataset is not an array of objects")
        keys = list(dict.fromkeys(key for item in payload for key in item))
        if not _COLUMN_LABELS.get(dataset_id):
            header = keys
        else:
            header = None
        yield (
            header,
            (
                [
                    _coerce(str(item[key])) if item.get(key) is not None else None
                    for key in keys
                ]
                for item in payload
            ),
        )
        return

    if dataset_id == "wso-current-polar-field-v1":
        records = _wso_current_rows(path.read_bytes())
        yield (
            None,
            (
                [
                    record["date"],
                    record["north"],
                    record["south"],
                    record["average"],
                    record["north_filtered"],
                    record["south_filtered"],
                    record["average_filtered"],
                ]
                for record in records
            ),
        )
        return

    with path.open(encoding="utf-8-sig", errors="replace", newline="") as file:
        rows = _parse_text_rows(file)
        first = next(rows, None)
        if first is None:
            raise ValueError("dataset file contains no parseable rows")
        # Skip leading prose and headers in the curated text formats.
        header = None
        while first is not None and _looks_like_header(first):
            if header is None and dataset_id not in _COLUMN_LABELS:
                header = first
            first = next(rows, None)
        body_rows = chain([first], rows) if first is not None else ()
        yield header, ([_coerce(cell) for cell in row] for row in body_rows)


def build_dataset_preview(dataset_id: str, path: Path) -> dict[str, Any]:
    """Build a bounded summary for a registered dataset file."""
    with _dataset_rows(dataset_id, path) as (header, rows):
        body = list(islice(rows, _MAX_PARSE_LINES))
    return _table_preview(dataset_id, header, body, file_name=path.name)


def build_dataset_page(
    dataset_id: str,
    path: Path,
    page: int,
    *,
    query: str = "",
    sort_by: str | None = None,
    sort_direction: str = "asc",
) -> dict[str, Any]:
    """Return a filtered, optionally sorted 200-row page."""
    if page < 1:
        raise ValueError("page must be a positive integer")
    if sort_direction not in {"asc", "desc"}:
        raise ValueError("sort_direction must be 'asc' or 'desc'")

    start = (page - 1) * _PAGE_SIZE
    current_rows: list[list[Any]] = []
    matching_rows: list[list[Any]] = []
    total_row_count = 0
    row_count = 0
    normalized_query = query.strip().casefold()
    with _dataset_rows(dataset_id, path) as (header, rows):
        width = len(header or [])
        for row in rows:
            total_row_count += 1
            width = max(width, len(row))
            if normalized_query and not any(
                normalized_query in str(cell).casefold()
                for cell in row
                if cell is not None
            ):
                continue
            row_count += 1
            if sort_by:
                matching_rows.append(row)
            elif start < row_count <= start + _PAGE_SIZE:
                current_rows.append(row)

    columns = _column_labels(dataset_id, header, width)
    if sort_by:
        try:
            sort_index = columns.index(sort_by)
        except ValueError as exc:
            raise ValueError(f"unknown sort column: {sort_by}") from exc

        present_rows = [
            row
            for row in matching_rows
            if sort_index < len(row) and row[sort_index] is not None
        ]
        missing_rows = [
            row
            for row in matching_rows
            if sort_index >= len(row) or row[sort_index] is None
        ]

        def sort_value(row: list[Any]) -> tuple[int, Any]:
            value = row[sort_index]
            if isinstance(value, (int, float)):
                return (0, float(value))
            return (1, str(value).casefold())

        present_rows.sort(key=sort_value, reverse=sort_direction == "desc")
        matching_rows = present_rows + missing_rows
        current_rows = matching_rows[start : start + _PAGE_SIZE]

    return {
        "columns": columns,
        "rows": current_rows,
        "row_count": row_count,
        "total_row_count": total_row_count,
        "page": page,
        "page_size": _PAGE_SIZE,
    }


def build_dataset_csv(dataset_id: str, path: Path) -> str:
    """Export all rows and columns using the same parsing as the preview."""
    with _dataset_rows(dataset_id, path) as (header, rows):
        body = list(rows)
    width = max(len(header or []), max((len(row) for row in body), default=0))
    output = StringIO(newline="")
    output.write("\ufeff")
    writer = csv.writer(output)
    writer.writerow(_column_labels(dataset_id, header, width))
    writer.writerows(chain(row, [None] * (width - len(row))) for row in body)
    return output.getvalue()


__all__ = ["build_dataset_csv", "build_dataset_page", "build_dataset_preview"]
