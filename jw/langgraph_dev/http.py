"""Compatibility import for :mod:`jw.http_api.http`."""

import sys

from jw.http_api import http as _shared

sys.modules[__name__] = _shared
