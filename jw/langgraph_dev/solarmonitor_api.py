"""Compatibility import for :mod:`jw.http_api.solarmonitor_api`."""

import sys

from jw.http_api import solarmonitor_api as _shared

sys.modules[__name__] = _shared
