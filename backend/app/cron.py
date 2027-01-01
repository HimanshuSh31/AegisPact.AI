from datetime import datetime, timedelta
from app.time_utils import utc_now

_CRON_ALIASES = {
    "hourly": "0 * * * *",
    "daily": "0 0 * * *",
    "weekly": "0 0 * * 0",
}

_MAX_DAYS_IN_MONTH = {
    1: 31,
    2: 29,
    3: 31,
    4: 30,
    5: 31,
    6: 30,
    7: 31,
    8: 31,
    9: 30,
    10: 31,
    11: 30,
    12: 31,
}


def _parse_cron_field(field: str, min_val: int, max_val: int) -> set[int]:
    values: set[int] = set()
    for part in field.split(","):
        part = part.strip()
        if not part:
            raise ValueError(f"Empty cron token in '{field}'")
        step = 1
        if "/" in part:
            base, step_str = part.split("/", 1)
            step = int(step_str)
            if step <= 0:
                raise ValueError(f"Invalid step '{step_str}'")
        else:
            base = part

        if base == "*":
            start, end = min_val, max_val
        elif "-" in base:
            s_str, e_str = base.split("-", 1)
            start, end = int(s_str), int(e_str)
        else:
            start = end = int(base)

        if start < min_val or end > max_val or start > end:
            raise ValueError(f"Cron value out of range [{min_val}, {max_val}]: '{part}'")
        values.update(range(start, end + 1, step))
    return values


def _parse_cron_expression(
    cron_expression: str,
) -> tuple[set[int], set[int], set[int], set[int], set[int], bool, bool]:
    expr = _CRON_ALIASES.get(cron_expression.lower().strip(), cron_expression.strip())
    parts = expr.split()
    if len(parts) != 5:
        raise ValueError("Cron expression must be 'hourly', 'daily', 'weekly', or 5 space-separated fields.")
    minutes = _parse_cron_field(parts[0], 0, 59)
    hours = _parse_cron_field(parts[1], 0, 23)
    doms = _parse_cron_field(parts[2], 1, 31)
    months = _parse_cron_field(parts[3], 1, 12)
    dows_raw = _parse_cron_field(parts[4], 0, 7)
    dows = {0 if d == 7 else d for d in dows_raw}
    dom_restricted = parts[2].strip() != "*"
    dow_restricted = parts[4].strip() != "*"

    if not any(d <= _MAX_DAYS_IN_MONTH[m] for m in months for d in doms):
        raise ValueError(f"Cron expression specifies an impossible calendar date: '{cron_expression}'")

    return minutes, hours, doms, months, dows, dom_restricted, dow_restricted


def calculate_next_run(cron_expression: str) -> datetime:
    minutes, hours, doms, months, dows, dom_restricted, dow_restricted = _parse_cron_expression(cron_expression)
    sorted_minutes = sorted(minutes)
    sorted_hours = sorted(hours)

    start_dt = utc_now().replace(second=0, microsecond=0) + timedelta(minutes=1)
    start_date = start_dt.date()

    # Check day-by-day across 4 years (max ~1,466 iterations instead of 2.1M minute iterations)
    for day_offset in range(1466):
        day = start_date + timedelta(days=day_offset)
        if day.month not in months:
            continue

        cron_dow = (day.weekday() + 1) % 7
        dom_match = day.day in doms
        dow_match = cron_dow in dows
        if dom_restricted and dow_restricted:
            day_ok = dom_match or dow_match
        else:
            day_ok = dom_match and dow_match
        if not day_ok:
            continue

        min_hour = start_dt.hour if day_offset == 0 else 0
        for h in sorted_hours:
            if h < min_hour:
                continue
            min_minute = start_dt.minute if (day_offset == 0 and h == start_dt.hour) else 0
            for m in sorted_minutes:
                if m < min_minute:
                    continue
                return datetime(day.year, day.month, day.day, h, m, 0)

    raise ValueError(f"Could not find next occurrence for cron expression: {cron_expression}")
