"""Compatibility import for :mod:`jw.http_api.solar_live_api`."""

import sys

from jw.http_api import solar_live_api as _shared

sys.modules[__name__] = _shared
