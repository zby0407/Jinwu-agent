"""Compatibility import for :mod:`jw.http_api.thread_title_api`."""

import sys

from jw.http_api import thread_title_api as _shared

sys.modules[__name__] = _shared
