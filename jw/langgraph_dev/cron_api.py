"""Compatibility import for :mod:`jw.http_api.cron_api`."""

import sys

from jw.http_api import cron_api as _shared

sys.modules[__name__] = _shared
