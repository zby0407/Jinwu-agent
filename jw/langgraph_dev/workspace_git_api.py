"""Compatibility import for :mod:`jw.http_api.workspace_git_api`."""

import sys

from jw.http_api import workspace_git_api as _shared

sys.modules[__name__] = _shared
