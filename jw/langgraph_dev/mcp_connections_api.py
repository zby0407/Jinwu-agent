"""Compatibility import for :mod:`jw.http_api.mcp_connections_api`."""

import sys

from jw.http_api import mcp_connections_api as _shared

sys.modules[__name__] = _shared
