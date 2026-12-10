"""Compatibility import for :mod:`jw.http_api.tasks_api`."""

import sys

from jw.http_api import tasks_api as _shared

sys.modules[__name__] = _shared
