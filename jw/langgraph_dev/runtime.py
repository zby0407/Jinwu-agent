"""Compatibility import for :mod:`jw.http_api.runtime`."""

import sys

from jw.http_api import runtime as _shared

sys.modules[__name__] = _shared
