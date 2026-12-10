"""Compatibility import for :mod:`jw.http_api.literature_credentials_api`."""

import sys

from jw.http_api import literature_credentials_api as _shared

sys.modules[__name__] = _shared
