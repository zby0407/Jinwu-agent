"""Minimal 5-field cron expression matching (standard cron semantics).

Supports ``*``, ``*/n``, ``a``, ``a-b``, ``a-b/n``, comma lists, and three-letter
month/weekday names. Day-of-month and day-of-week follow standard cron OR
semantics: when both fields are restricted, a datetime matching either field
fires. No external dependency — the runtime only needs next-fire computation,
not the full croniter surface.
"""

from __future__ import annotations

from datetime import datetime, timedelta

_MONTH_NAMES = {
    "jan": 1,
    "feb": 2,
    "mar": 3,
    "apr": 4,
    "may": 5,
    "jun": 6,
    "jul": 7,
    "aug": 8,
    "sep": 9,
    "oct": 10,
    "nov": 11,
    "dec": 12,
}
_DOW_NAMES = {
    "sun": 0,
    "mon": 1,
    "tue": 2,
    "wed": 3,
    "thu": 4,
    "fri": 5,
    "sat": 6,
}

FIELD_RANGES = {
    "minute": (0, 59),
    "hour": (0, 23),
    "day": (1, 31),
    "month": (1, 12),
    "weekday": (0, 7),  # 0 and 7 both mean Sunday
}


class CronExpressionError(ValueError):
    """Raised when a cron expression cannot be parsed."""


def _parse_field(
    field: str, low: int, high: int, names: dict[str, int] | None
) -> set[int]:
    field = field.strip().lower()
    if names:
        for name, value in names.items():
            field = field.replace(name, str(value))
    values: set[int] = set()
    for part in field.split(","):
        part = part.strip()
        if not part:
            raise CronExpressionError(f"empty list item in {field!r}")
        if "/" in part:
            base, step_text = part.split("/", 1)
            try:
                step = int(step_text)
            except ValueError as exc:
                raise CronExpressionError(f"invalid step in {part!r}") from exc
            if step < 1:
                raise CronExpressionError(f"step must be positive in {part!r}")
        else:
            base, step = part, 1
        if base == "*":
            start, end = low, high
        elif "-" in base:
            start_text, end_text = base.split("-", 1)
            try:
                start, end = int(start_text), int(end_text)
            except ValueError as exc:
                raise CronExpressionError(f"invalid range in {part!r}") from exc
        else:
            try:
                start = int(base)
            except ValueError as exc:
                raise CronExpressionError(f"invalid value in {part!r}") from exc
            end = high if step > 1 else start
        if start < low or end > high or start > end:
            raise CronExpressionError(f"value out of range in {part!r}")
        values.update(range(start, end + 1, step))
    if not values:
        raise CronExpressionError(f"no values in {field!r}")
    return values


class CronExpression:
    """A parsed 5-field cron expression."""

    def __init__(self, expression: str):
        parts = expression.split()
        if len(parts) != 5:
            raise CronExpressionError(
                f"cron expression must have 5 fields, got {len(parts)}"
            )
        self.expression = expression
        self.minutes = _parse_field(parts[0], *FIELD_RANGES["minute"], None)
        self.hours = _parse_field(parts[1], *FIELD_RANGES["hour"], None)
        self.days = _parse_field(parts[2], *FIELD_RANGES["day"], None)
        self.months = _parse_field(parts[3], *FIELD_RANGES["month"], _MONTH_NAMES)
        raw_weekdays = _parse_field(parts[4], *FIELD_RANGES["weekday"], _DOW_NAMES)
        # Normalize Sunday: cron accepts both 0 and 7.
        self.weekdays = {0 if value == 7 else value for value in raw_weekdays}
        self._day_restricted = parts[2].strip() != "*"
        self._weekday_restricted = parts[4].strip() != "*"

    def matches(self, moment: datetime) -> bool:
        """True when ``moment`` (already in the schedule timezone) fires."""
        if moment.minute not in self.minutes or moment.hour not in self.hours:
            return False
        if moment.month not in self.months:
            return False
        # Python weekday(): Monday=0..Sunday=6; cron: Sunday=0..Saturday=6.
        cron_weekday = (moment.weekday() + 1) % 7
        day_match = moment.day in self.days
        weekday_match = cron_weekday in self.weekdays
        if self._day_restricted and self._weekday_restricted:
            return day_match or weekday_match
        return day_match and weekday_match

    def next_after(self, moment: datetime, *, limit_days: int = 366 * 2) -> datetime:
        """Return the first fire time strictly after ``moment``.

        Iterates minute-by-minute but skips ahead by hour/day when possible;
        bounded so a pathological expression cannot loop forever.
        """
        candidate = moment.replace(second=0, microsecond=0) + timedelta(minutes=1)
        deadline = moment + timedelta(days=limit_days)
        while candidate <= deadline:
            if candidate.month not in self.months:
                # Jump to the first day of the next month.
                if candidate.month == 12:
                    candidate = candidate.replace(
                        year=candidate.year + 1, month=1, day=1, hour=0, minute=0
                    )
                else:
                    candidate = candidate.replace(
                        month=candidate.month + 1, day=1, hour=0, minute=0
                    )
                continue
            if not self._date_matches(candidate):
                candidate = (candidate + timedelta(days=1)).replace(hour=0, minute=0)
                continue
            if candidate.hour not in self.hours:
                candidate = (candidate + timedelta(hours=1)).replace(minute=0)
                continue
            if candidate.minute not in self.minutes:
                candidate += timedelta(minutes=1)
                continue
            return candidate
        raise CronExpressionError(
            f"no fire time within {limit_days} days for {self.expression!r}"
        )

    def _date_matches(self, moment: datetime) -> bool:
        cron_weekday = (moment.weekday() + 1) % 7
        day_match = moment.day in self.days
        weekday_match = cron_weekday in self.weekdays
        if self._day_restricted and self._weekday_restricted:
            return day_match or weekday_match
        return day_match and weekday_match


def validate_cron(expression: str) -> str | None:
    """Return an error message when the expression is invalid, else None."""
    try:
        CronExpression(expression)
    except CronExpressionError as exc:
        return str(exc)
    return None
