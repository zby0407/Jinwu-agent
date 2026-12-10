"""Compatibility import for :mod:`jw.http_api.maintenance`."""

import sys

from jw.http_api import maintenance as _shared

sys.modules[__name__] = _shared
