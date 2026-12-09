"""Compatibility import for :mod:`jw.http_api.knowledge_api`."""

import sys

from jw.http_api import knowledge_api as _shared

sys.modules[__name__] = _shared
