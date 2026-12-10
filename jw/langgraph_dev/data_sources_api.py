"""Compatibility import for :mod:`jw.http_api.data_sources_api`."""

import sys

from jw.http_api import data_sources_api as _shared

sys.modules[__name__] = _shared
