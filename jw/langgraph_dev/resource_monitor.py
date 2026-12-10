"""Compatibility import for :mod:`jw.http_api.resource_monitor`."""

import sys

from jw.http_api import resource_monitor as _shared

sys.modules[__name__] = _shared
