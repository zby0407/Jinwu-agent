"""Compatibility import for :mod:`jw.http_api.daily_papers_api`."""

import sys

from jw.http_api import daily_papers_api as _shared

sys.modules[__name__] = _shared
